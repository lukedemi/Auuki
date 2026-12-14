/**
 * @jest-environment jsdom
 */
import { ahead, nextChange, FUTURE } from '../src/views/live-chart.js';

// 2 x (60 s at 120%, 30 s at 50%), then a stair of a ramp, then a SIM step
const workout = {intervals: [
    {steps: [{duration: 300, power: 0.6}]},
    {steps: [{duration: 60, power: 1.2}, {duration: 30, power: 0.5}]},
    {steps: [{duration: 60, power: 1.2}, {duration: 30, power: 0.5}]},
    {steps: [{duration: 10, power: 0.5}, {duration: 10, power: 0.55}, {duration: 10, power: 0.6}]},
    {steps: [{duration: 60, slope: 2}]},
]};
const base = {workout, ftp: 250, intensity: 100};

describe('the live chart looks ahead', () => {
    test('a third of a fixed window is the future', () => {
        expect(FUTURE).toBeCloseTo(1 / 3);
    });

    test('30 s left in the warm-up: the next interval comes in at 0:30', () => {
        const b = ahead({...base, iv: 0, st: 0, stepLeft: 30, target: 150, seconds: 200});
        expect(b[0]).toEqual({from: 0, to: 30, w: 150});
        expect(b[1]).toEqual({from: 30, to: 90, w: 300});
        expect(b[2]).toEqual({from: 90, to: 120, w: 125});
        expect(b[3]).toEqual({from: 120, to: 180, w: 300});
        expect(b[4]).toEqual({from: 180, to: 200, w: 125});      // clipped to the window
        expect(nextChange(b)).toEqual({from: 30, w: 300});
    });

    test('the step running keeps its live target (a nudge); later steps follow the workout %', () => {
        const b = ahead({...base, intensity: 90, iv: 1, st: 0, stepLeft: 20, target: 310, seconds: 60});
        expect(b[0]).toEqual({from: 0, to: 20, w: 310});
        expect(b[1]).toEqual({from: 20, to: 50, w: 113});        // 125 x 90%
        expect(b[2].w).toBe(270);                                 // 300 x 90%
    });

    test('a ramp stays a stair, and a SIM step is a gap that ends the forecast', () => {
        const b = ahead({...base, iv: 2, st: 1, stepLeft: 5, target: 125, seconds: 600});
        // 125 for 5 s merges with the stair's first 125 W step
        expect(b[0]).toEqual({from: 0, to: 15, w: 125});
        expect(b[1]).toEqual({from: 15, to: 25, w: 138});
        expect(b[2]).toEqual({from: 25, to: 35, w: 150});
        expect(b).toHaveLength(3);
        expect(nextChange(b)).toEqual({from: 15, w: 138});
        // on the last stair step, the next change is to free riding
        expect(nextChange(ahead({...base, iv: 3, st: 2, stepLeft: 4, target: 150, seconds: 600}))).toEqual({from: 4, w: 0});
    });

    test('nothing loaded, nothing ahead', () => {
        expect(ahead({...base, workout: null, iv: 0, st: 0, stepLeft: 10, target: 100, seconds: 60})).toEqual([]);
        expect(nextChange([])).toBe(null);
    });
});

import { powerTop, hrRange } from '../src/views/live-chart.js';

// Nov 26, 2026: "pick an axis and stick with it"
describe('the live chart keeps one axis for the ride', () => {
    const ftp = 250;
    const threshold = {intervals: [{steps: [{duration: 600, power: 0.6}]}, {steps: [{duration: 720, power: 1.0}]}, {steps: [{duration: 300, power: 0.5}]}]};
    test('the hardest target plus 15%, whatever the window holds', () => {
        expect(powerTop({workout: threshold, ftp})).toBe(288);            // 250 x 1.15
    });
    test('an easy workout still shows FTP', () => {
        expect(powerTop({workout: {intervals: [{steps: [{duration: 3600, power: 0.65}]}]}, ftp})).toBe(275);
    });
    test('the workout % moves it; a free ride gets 150%; the ramp test tops out at 250%', () => {
        expect(powerTop({workout: threshold, ftp, intensity: 110})).toBe(316);
        expect(powerTop({workout: null, ftp})).toBe(375);
        expect(powerTop({workout: {intervals: [{steps: [{duration: 60, power: 2.0}]}]}, ftp})).toBe(575);
        expect(powerTop({workout: {intervals: [{steps: [{duration: 60, power: 3.0}]}]}, ftp})).toBe(625);
    });
    test('heart rate: 80 to 190, widened and never narrowed', () => {
        expect(hrRange([120, 150])).toEqual([80, 190]);
        expect(hrRange([75, 192])).toEqual([70, 197]);
        expect(hrRange([130], [70, 197])).toEqual([70, 197]);
    });
});

// Dec 14, 2026: 10 min · 30 min · 1 hr · Ride, Ride looking ahead like the
// rest, and at the workout's end the now line walking to the right edge.
import { frame, WINDOWS } from '../src/views/live-chart.js';

describe('the live chart windows', () => {
    const nowAt = ({from, to}, last) => (last - from) / (to - from);

    test('10 min, 30 min, 1 hr and Ride', () => {
        expect(WINDOWS.map((w) => w.label)).toEqual(['10 min', '30 min', '1 hr', 'Ride']);
    });

    test('every window puts now two-thirds across while the workout has time left', () => {
        for(const w of WINDOWS) {
            const last = 5400;
            const f = frame({span: w.s, last, remaining: 3600});
            expect(nowAt(f, last)).toBeCloseTo(2 / 3);
        }
        // Ride covers the whole ride so far
        const r = frame({span: Infinity, last: 5400, remaining: 3600});
        expect(r.from).toBe(0);
        expect(r.to).toBeCloseTo(8100);
    });

    test('Ride opens like the 10-minute window, then grows from the start', () => {
        const a = frame({span: Infinity, last: 100, remaining: 3600}), b = frame({span: 600, last: 100, remaining: 3600});
        expect(a.from).toBeCloseTo(b.from);
        expect(a.to).toBeCloseTo(b.to);
        const f = frame({span: Infinity, last: 1200, remaining: 3600});
        expect(f.from).toBe(0);
        expect(nowAt(f, 1200)).toBeCloseTo(2 / 3);
    });

    test('near the end the window stops at the end and now walks right', () => {
        // 2:25 workout, 2:20 in: 5 minutes left
        const last = 8400, remaining = 300;
        // the 10-minute window looks 3:20 ahead, so it is still scrolling
        expect(nowAt(frame({span: 600, last, remaining}), last)).toBeCloseTo(2 / 3);
        // the 30-minute window looks 10 minutes ahead: it stops at the end
        const thirty = frame({span: 1800, last, remaining});
        expect(thirty).toEqual({from: 6900, to: 8700});
        expect(nowAt(thirty, last)).toBeCloseTo(5 / 6);
        // and Ride (it would look 70 minutes ahead)
        expect(frame({span: Infinity, last, remaining})).toEqual({from: 0, to: 8700});
        // the last second: now at the right edge
        expect(nowAt(frame({span: 1800, last: 8699, remaining: 1}), 8699)).toBeCloseTo(1, 2);
    });

    test('with nothing ahead, the window is all past', () => {
        expect(frame({span: 3600, last: 7200, remaining: null})).toEqual({from: 3600, to: 7200});
        expect(frame({span: Infinity, last: 7200, remaining: null})).toEqual({from: 0, to: 7200});
        expect(frame({span: Infinity, last: 20, remaining: null})).toEqual({from: 0, to: 60});
    });
});
