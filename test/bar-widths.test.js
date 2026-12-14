// Dec 14, 2026: four 1-minute overs drawn 7, 6, 6 and 7 px wide.
import { barWidths } from '../src/views/bar-widths.js';

// today's over-unders, as the .zwo splits it: one bar per step
const warm = [900, 30, 60, 30, 60, 300];
const set = [120, 60, 120, 60, 120, 60, 120, 60, 120];
const durations = [...warm, ...set, 360, ...set, 360, ...set, 360, 3120, 600];

describe('barWidths', () => {
    for(const [width, dpr] of [[1470, 1], [1470, 2], [1100, 1.25], [3840, 1], [733, 1.5]]) {
        test(`equal steps are equal, and the bars fill ${width} px at ${dpr}x`, () => {
            const w = barWidths(durations, width, dpr);
            const sum = w.reduce((a, x) => a + x, 0);
            expect(Math.abs(sum - Math.floor(width * dpr) / dpr)).toBeLessThan(1e-9);
            const longest = durations.indexOf(Math.max(...durations));
            const byDur = {};
            durations.forEach((d, i) => { if(i !== longest) (byDur[d] ??= new Set()).add(w[i]); });
            for(const [d, set] of Object.entries(byDur)) expect([d, set.size]).toEqual([d, 1]);
            for(const x of w) expect(Number.isInteger(Math.round(x * dpr * 1e9) / 1e9)).toBe(true);
        });
    }
    test('a tiny step still shows, and nothing breaks on an empty workout', () => {
        expect(barWidths([5, 7200], 300)[0]).toBe(1);
        expect(barWidths([], 300)).toEqual([]);
        expect(barWidths([60], 0)).toEqual([0]);
    });
});
