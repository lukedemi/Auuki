/**
 * @jest-environment jsdom
 */
import { placeSamples, stepStarts } from '../src/views/graph-place.js';
import { LiveSamples } from '../src/live-samples.js';
import { heroOf } from '../src/views/home-today.js';

// Dec 18, 2026: two bugs on one morning.
const W = {intervals: [
    {duration: 30, steps: [{duration: 10}, {duration: 10}, {duration: 10}]},
    {duration: 600, steps: [{duration: 600}]},
    {duration: 60, steps: [{duration: 60}]},
]};
const run = (iv, st, n, t0) => Array.from({length: n}, (_, k) => ({t: t0 + k, iv, st, w: 200, hr: 140}));

describe('the workout graph places each second at its step', () => {
    test('step starts', () => {
        expect(stepStarts(W)[0].map((s) => s.start)).toEqual([0, 10, 20]);
        expect(stepStarts(W)[1][0]).toEqual({start: 30, dur: 600});
    });

    test('a ride from the start lands where the clock says', () => {
        const rows = [...run(0, 0, 10, 1), ...run(0, 1, 10, 11), ...run(0, 2, 10, 21), ...run(1, 0, 15, 31)];
        const p = placeSamples(rows, W, {iv: 1, st: 0, stepLeft: 585, running: true});
        expect(p.map((x) => x.pos)).toEqual(rows.map((r) => r.t));
    });

    test('a clock ahead of the workout (a restore, a switch) still lands on the step', () => {
        // the clock says 400 s, but the workout is 15 s into the 600 s step
        const rows = run(1, 0, 15, 386);
        const p = placeSamples(rows, W, {iv: 1, st: 0, stepLeft: 585, running: true});
        expect(p.at(-1).pos).toBe(45);
        expect(p[0].pos).toBe(31);
    });

    test('a finished step ends at its end; seconds with no step keep the clock', () => {
        const rows = [{t: 1, iv: -1, st: -1}, {t: 2}, ...run(0, 0, 8, 3)];
        const p = placeSamples(rows, W, {iv: 0, st: 1, stepLeft: 10, running: true});
        expect(p.slice(0, 2).map((x) => x.pos)).toEqual([1, 2]);
        expect(p.at(-1).pos).toBe(10);
    });
});

describe('a reloaded ride counts seconds, not R-R records', () => {
    test('the HRV rows are left out', () => {
        const ls = LiveSamples();
        const recs = [];
        for(let i = 0; i < 177; i++) { recs.push({timestamp: i, power: 200, heart_rate: 140, cadence: 90}); recs.push({time: [800, 810]}); }
        ls.onRestore(recs);
        expect(ls.all().length).toBe(177);
        expect(ls.all().at(-1).t).toBe(177);
        expect(ls.all()[0].cad).toBe(90);
    });
});

describe('pedalling starts the workout the home page shows', () => {
    const today = '2026-12-18';
    const plan = {id: 'p1', intervals: [], meta: {startDateLocal: '2026-12-18T00:00:00', name: 'Capped'}};
    const endurance = {id: 'e1', intervals: [], meta: {name: 'Endurance 60 min'}};
    const other = {id: 'o1', intervals: [], meta: {name: 'Imported'}};

    test("today's plan over the default loaded on page load", () => {
        expect(heroOf({planned: [plan], library: [endurance], loaded: endurance, today}).workout.id).toBe('p1');
    });
    test('a workout loaded from elsewhere outranks the plan', () => {
        expect(heroOf({planned: [plan], library: [endurance], loaded: other, chosen: true, today}).workout.id).toBe('o1');
    });
    test('a pick on the page outranks both', () => {
        expect(heroOf({picked: {source: 'library', id: 'e1'}, planned: [plan], library: [endurance], loaded: other, chosen: true, today}).workout.id).toBe('e1');
    });
    test('during a ride, the ride', () => {
        expect(heroOf({picked: {source: 'library', id: 'e1'}, planned: [plan], library: [endurance], loaded: other, riding: true, today}).workout.id).toBe('o1');
    });
});

