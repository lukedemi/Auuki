//
// The Strava copy of a ride, with the pauses taken out of its clock
// (rider, Dec 22, 2026: "my paused time is not getting removed from my
// moving time … It seems fine on intervals.icu").
//
// The .fit infERGno writes is right: a timer stop and start round every
// pause, no records inside one, and total_timer_time without them —
// intervals.icu reads it that way. Strava does not. For an indoor ride
// (no GPS) it reports moving time = elapsed time whatever the file says:
// every infERGno ride on his account, and his Garmin Edge's indoor files
// with their own pauses, came back with the two equal (Dec 21: 4:46:43
// both, against 4:10:11 of timer time and 36 min paused).
//
// So the file sent to Strava closes the gaps: every timestamp after a
// pause moves back by the time paused, and each lap's and the session's
// total_elapsed_time becomes its total_timer_time. Strava then shows the
// riding time as both moving and elapsed. intervals.icu and the file kept
// on this device are untouched.
//
// Byte-level and in place: the file's size, layout and every value but the
// times stay as written; only the file CRC is recomputed.
//

const FIT_EPOCH_INVALID = 0xFFFFFFFF;

const MESG = {file_id: 0, session: 18, lap: 19, event: 21};
const FIELD = {timestamp: 253, start_time: 2, time_created: 4, elapsed: 7, timer: 8};
const EVENT_TIMER = 0;
const EVENT_TYPE = {start: 0, stop: 1, stop_all: 4};

function crc16(bytes, start, end) {
    const table = [
        0x0000, 0xCC01, 0xD801, 0x1400, 0xF001, 0x3C00, 0x2800, 0xE401,
        0xA001, 0x6C00, 0x7800, 0xB401, 0x5000, 0x9C01, 0x8801, 0x4400,
    ];
    let crc = 0;
    for(let i = start; i < end; i++) {
        const byte = bytes[i];
        let tmp = table[crc & 0xF];
        crc = (crc >> 4) & 0x0FFF;
        crc = crc ^ tmp ^ table[byte & 0xF];
        tmp = table[crc & 0xF];
        crc = (crc >> 4) & 0x0FFF;
        crc = crc ^ tmp ^ table[(byte >> 4) & 0xF];
    }
    return crc;
}

// Uint8Array -> {headerSize, dataEnd, messages: [{mesg, little, fields: {num: {offset, size}}}]}
// Throws on anything it does not understand (compressed timestamps, a
// truncated file); the caller then sends the file as it was.
export function readMessages(bytes) {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const headerSize = bytes[0];
    if(headerSize !== 12 && headerSize !== 14) throw new Error('fit: bad header size');
    const dataSize = view.getUint32(4, true);
    const dataEnd = headerSize + dataSize;
    if(dataEnd + 2 > bytes.length) throw new Error('fit: truncated');

    const definitions = {};
    const messages = [];
    let i = headerSize;
    while(i < dataEnd) {
        const header = bytes[i++];
        if(header & 0x80) throw new Error('fit: compressed timestamp header');
        const local = header & 0x0F;
        if(header & 0x40) {
            const hasDev = (header & 0x20) !== 0;
            const little = bytes[i + 1] === 0;
            const mesg = view.getUint16(i + 2, little);
            const count = bytes[i + 4];
            i += 5;
            const fields = [];
            let size = 0;
            for(let f = 0; f < count; f++) {
                fields.push({num: bytes[i], size: bytes[i + 1], at: size});
                size += bytes[i + 1];
                i += 3;
            }
            if(hasDev) {
                const devCount = bytes[i++];
                for(let f = 0; f < devCount; f++) { size += bytes[i + 1]; i += 3; }
            }
            definitions[local] = {mesg, little, fields, size};
        } else {
            const def = definitions[local];
            if(!def) throw new Error('fit: data before its definition');
            const fields = {};
            for(const f of def.fields) fields[f.num] = {offset: i + f.at, size: f.size};
            messages.push({mesg: def.mesg, little: def.little, fields});
            i += def.size;
        }
    }
    if(i !== dataEnd) throw new Error('fit: records overrun the data size');
    return {headerSize, dataEnd, messages};
}

function u32(view, field, little) {
    if(!field || field.size !== 4) return null;
    const v = view.getUint32(field.offset, little);
    return v === FIT_EPOCH_INVALID ? null : v;
}

// [{timestamp, type: 'start'|'stop'}] -> [[stop, start]]
export function pausesOf(events) {
    const out = [];
    let stoppedAt = null;
    for(const e of [...events].sort((a, b) => a.timestamp - b.timestamp)) {
        if(e.type === 'stop' && stoppedAt === null) stoppedAt = e.timestamp;
        else if(e.type === 'start' && stoppedAt !== null) {
            if(e.timestamp > stoppedAt) out.push([stoppedAt, e.timestamp]);
            stoppedAt = null;
        }
    }
    return out;
}

// a time on the ride's clock -> the same moment with the pauses before it taken out
export function shiftOf(pauses) {
    return (ts) => {
        let out = ts;
        for(const [stop, start] of pauses) {
            if(ts >= start) out -= start - stop;
            else if(ts > stop) out -= ts - stop;
        }
        return out;
    };
}

// Uint8Array | ArrayBuffer -> {bytes: Uint8Array, paused: Int (seconds)}
export function stripPauses(input) {
    const src = input instanceof Uint8Array ? input : new Uint8Array(input);
    const bytes = new Uint8Array(src);   // a copy; the original is left alone
    const view = new DataView(bytes.buffer);
    const {dataEnd, messages} = readMessages(bytes);

    const events = [];
    for(const m of messages) {
        if(m.mesg !== MESG.event) continue;
        const ev = m.fields[0], type = m.fields[1];
        if(!ev || !type || bytes[ev.offset] !== EVENT_TIMER) continue;
        const t = bytes[type.offset];
        const ts = u32(view, m.fields[FIELD.timestamp], m.little);
        if(ts === null) continue;
        if(t === EVENT_TYPE.start) events.push({timestamp: ts, type: 'start'});
        if(t === EVENT_TYPE.stop || t === EVENT_TYPE.stop_all) events.push({timestamp: ts, type: 'stop'});
    }
    const pauses = pausesOf(events);
    const paused = pauses.reduce((acc, [a, b]) => acc + b - a, 0);
    if(!paused) return {bytes: src, paused: 0};

    const shift = shiftOf(pauses);
    const move = (field, little) => {
        const v = u32(view, field, little);
        if(v !== null) view.setUint32(field.offset, shift(v), little);
    };
    for(const m of messages) {
        move(m.fields[FIELD.timestamp], m.little);
        if(m.mesg === MESG.lap || m.mesg === MESG.session) {
            move(m.fields[FIELD.start_time], m.little);
            // elapsed = timer: with the pauses gone they are the same time
            const timer = u32(view, m.fields[FIELD.timer], m.little);
            const elapsed = m.fields[FIELD.elapsed];
            if(timer !== null && elapsed?.size === 4) view.setUint32(elapsed.offset, timer, m.little);
        }
        if(m.mesg === MESG.file_id) move(m.fields[FIELD.time_created], m.little);
    }

    const crc = crc16(bytes, 0, dataEnd);
    view.setUint16(dataEnd, crc, true);
    return {bytes, paused};
}

// Blob -> Blob, the Strava copy; the ride as it was when it cannot be read
export async function stripPausesBlob(blob) {
    try {
        const {bytes, paused} = stripPauses(await blob.arrayBuffer());
        if(!paused) return blob;
        return new Blob([bytes], {type: blob.type || 'application/octet-stream'});
    } catch(e) {
        console.warn(':strava :strip-pauses :skipped', e?.message ?? e);
        return blob;
    }
}

export default Object.freeze({stripPauses, stripPausesBlob, pausesOf, shiftOf, readMessages});
