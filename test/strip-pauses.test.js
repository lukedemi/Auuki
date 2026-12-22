/**
 * @jest-environment jsdom
 */

// The Strava copy of a ride: pauses taken out of the clock, because Strava
// shows an indoor ride's moving time as its elapsed time (Dec 22, 2026).

const { fit } = require('../src/fit/fit.js');
const { stripPauses, readMessages, pausesOf, shiftOf } = require('../src/fit/strip-pauses.js');

const FIT_EPOCH_MS = Date.UTC(1989, 11, 31, 0, 0, 0);
const toFit = (ms) => Math.round((ms - FIT_EPOCH_MS) / 1000);

function ride() {
    // 60 s riding, paused 300 s, 60 s riding
    const t0 = Date.UTC(2026, 11, 21, 14, 0, 0);
    const resume = t0 + 360000;
    const sec = (base, n) => Array.from({length: n}, (_, i) => base + i * 1000);
    const times = [...sec(t0, 60), ...sec(resume, 60)];
    const records = times.map((timestamp, i) => ({
        timestamp, power: 200, cadence: 85, speed: 9, heart_rate: 120, distance: i * 9,
        grade: 0, altitude: 0, position_lat: 0, position_long: 0, device_index: 0,
    }));
    const end = resume + 59000;
    const laps = [{timestamp: end, start_time: t0}];
    const events = [
        {timestamp: t0, type: 'start'},
        {timestamp: t0 + 60000, type: 'stop'},
        {timestamp: resume, type: 'start'},
        {timestamp: end, type: 'stop'},
    ];
    const bytes = fit.localActivity.encode({records, laps, events, ftp: 282});
    return {t0, resume, end, bytes: new Uint8Array(bytes.buffer ?? bytes)};
}

function fieldsOf(bytes, mesg) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    return readMessages(bytes).messages
        .filter((m) => m.mesg === mesg)
        .map((m) => Object.fromEntries(Object.entries(m.fields)
            .filter(([, f]) => f.size === 4)
            .map(([n, f]) => [n, view.getUint32(f.offset, m.little)])));
}

function crcOk(bytes) {
    const table = [0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
        0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400];
    let crc = 0;
    for(const byte of bytes) {
        let tmp = table[crc & 0xF];
        crc = ((crc >> 4) & 0x0FFF) ^ tmp ^ table[byte & 0xF];
        tmp = table[crc & 0xF];
        crc = ((crc >> 4) & 0x0FFF) ^ tmp ^ table[(byte >> 4) & 0xF];
    }
    return crc === 0;   // a FIT file with its CRC appended checks to zero
}

describe('strip pauses for Strava', () => {
    test('pauses come from timer stop -> start pairs', () => {
        const p = pausesOf([
            {timestamp: 0, type: 'start'}, {timestamp: 60, type: 'stop'},
            {timestamp: 360, type: 'start'}, {timestamp: 419, type: 'stop'},
        ]);
        expect(p).toEqual([[60, 360]]);
        const shift = shiftOf(p);
        expect(shift(59)).toBe(59);
        expect(shift(200)).toBe(60);    // inside the pause: pinned to where it began
        expect(shift(360)).toBe(60);
        expect(shift(419)).toBe(119);
    });

    test('every record after the pause moves back by it; the records and the data are kept', () => {
        const {t0, resume, end, bytes} = ride();
        const {bytes: out, paused} = stripPauses(bytes);
        expect(paused).toBe(300);
        expect(out.length).toBe(bytes.length);
        expect(crcOk(out)).toBe(true);

        const before = fieldsOf(bytes, 20).map((r) => r[253]);
        const after = fieldsOf(out, 20).map((r) => r[253]);
        expect(after.length).toBe(120);
        expect(before[60]).toBe(toFit(resume));
        expect(after[60]).toBe(toFit(t0 + 60000));
        expect(after[after.length - 1]).toBe(toFit(end) - 300);
        // one second apart all the way through: no gap left for Strava to count
        expect(after.every((t, i) => i === 0 || t - after[i - 1] === 1)).toBe(true);
    });

    test('session and laps: elapsed becomes the timer time', () => {
        const {bytes} = ride();
        const before = fieldsOf(bytes, 18)[0];
        expect(before[7]).toBeGreaterThan(before[8]);   // elapsed > timer while the pause is in it
        const {bytes: out} = stripPauses(bytes);
        for(const mesg of [18, 19]) {
            for(const m of fieldsOf(out, mesg)) expect(m[7]).toBe(m[8]);
        }
        const s = fieldsOf(out, 18)[0];
        expect(s[253] - s[2]).toBe(Math.round(s[8] / 1000));
    });

    test('a ride with no pause goes as it was', () => {
        const t0 = Date.UTC(2026, 11, 21, 14, 0, 0);
        const records = Array.from({length: 30}, (_, i) => ({
            timestamp: t0 + i * 1000, power: 200, cadence: 85, speed: 9, heart_rate: 120, distance: i * 9,
            grade: 0, altitude: 0, position_lat: 0, position_long: 0, device_index: 0,
        }));
        const laps = [{timestamp: t0 + 29000, start_time: t0}];
        const events = [{timestamp: t0, type: 'start'}, {timestamp: t0 + 29000, type: 'stop'}];
        const bytes = new Uint8Array(fit.localActivity.encode({records, laps, events, ftp: 282}).buffer);
        const res = stripPauses(bytes);
        expect(res.paused).toBe(0);
        expect(res.bytes).toBe(bytes);
    });
});
