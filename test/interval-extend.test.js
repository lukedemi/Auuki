/**
 * @jest-environment jsdom
 */

const v8 = require('node:v8');
global.structuredClone = global.structuredClone ?? ((v) => v8.deserialize(v8.serialize(v)));
const { extendInterval, isRamp } = require('../src/workouts/extend.js');
const { zwo } = require('../src/workouts/zwo.js');

const workout = () => ({
    meta: {name: 'Z2', duration: 3600},
    intervals: [
        {duration: 600, steps: [{duration: 600, power: 0.6}]},
        {duration: 2400, steps: [{duration: 2400, power: 0.7}]},
        // a cool-down ramp as Auuki stores it: 10 s steps
        {duration: 600, steps: Array.from({length: 60}, (_, k) => ({duration: 10, power: 0.6 - k * 0.002}))},
    ],
});

describe('more time on an interval', () => {
    test('a steady interval gets 5 minutes, and so does the workout', () => {
        const w = workout();
        const res = extendInterval(w, 1, 300);
        expect(res.workout.intervals[1].duration).toBe(2700);
        expect(res.workout.intervals[1].steps[0].duration).toBe(2700);
        expect(res.workout.meta.duration).toBe(3900);
        expect(res.last).toBe(0);
    });
    test('a ramp finishes and then holds its last power', () => {
        const res = extendInterval(workout(), 2, 300);
        const steps = res.workout.intervals[2].steps;
        expect(steps[58].duration).toBe(10);
        expect(steps[59].duration).toBe(310);
        expect(res.workout.intervals[2].duration).toBe(900);
    });
    test('the original workout is untouched; twice is ten minutes', () => {
        const w = workout();
        const once = extendInterval(w, 1, 300).workout;
        const twice = extendInterval(once, 1, 300).workout;
        expect(w.intervals[1].duration).toBe(2400);
        expect(twice.intervals[1].duration).toBe(3000);
    });
    test('nothing to extend: no such interval, or one measured in distance', () => {
        expect(extendInterval(workout(), 9, 300)).toBe(null);
        expect(extendInterval({intervals: [{distance: 1000, steps: [{distance: 1000}]}]}, 0, 300)).toBe(null);
    });

    // Dec 20, 2026: "I was in the middle of a 30-15 set, and I was trying to
    // extend the float, but it extended every single float"
    const thirtyFifteen = () => zwo.readToInterval(`<workout_file><name>30/15</name><workout>
        <SteadyState Duration="120" Power="0.55"/>
        <IntervalsT Repeat="13" OnDuration="30" OffDuration="15" OnPower="1.22" OffPower="0.68"/>
        <SteadyState Duration="180" Power="0.55"/>
    </workout></workout_file>`);

    test('a float in a 30/15 set: that float only, not every float', () => {
        const w = thirtyFifteen();
        expect(w.intervals.length).toBe(1 + 26 + 1);
        const floats = (x) => x.intervals.slice(1, 27).filter((_, i) => i % 2 === 1).map((iv) => iv.steps[0].duration);
        const res = extendInterval(w, 8, 300, 0);              // the 4th float
        expect(floats(res.workout)).toEqual([15, 15, 15, 315, 15, 15, 15, 15, 15, 15, 15, 15, 15]);
        expect(res.workout.intervals[8].duration).toBe(315);
        expect(res.workout.intervals.reduce((a, iv) => a + iv.duration, 0)).toBe(120 + 13 * 45 + 180 + 300);
        expect(floats(w)).toEqual(Array(13).fill(15));          // the original untouched
    });

    test('a workout whose repeats already share one step (saved before the fix)', () => {
        const off = {duration: 15, power: 0.68};
        const w = {intervals: [{duration: 15, steps: [off]}, {duration: 15, steps: [off]}, {duration: 15, steps: [off]}]};
        const res = extendInterval(w, 1, 60, 0);
        expect(res.workout.intervals.map((iv) => iv.steps[0].duration)).toEqual([15, 75, 15]);
        expect(res.workout.intervals.map((iv) => iv.duration)).toEqual([15, 75, 15]);
    });

    test('one interval of reps and floats: the step being ridden grows, not the last', () => {
        const w = {intervals: [{duration: 90, steps: [{duration: 30, power: 1.2}, {duration: 15, power: 0.6}, {duration: 30, power: 1.2}, {duration: 15, power: 0.6}]}]};
        const res = extendInterval(w, 0, 60, 1);
        expect(res.step).toBe(1);
        expect(res.workout.intervals[0].steps.map((s) => s.duration)).toEqual([30, 75, 30, 15]);
        expect(res.workout.intervals[0].duration).toBe(150);
    });

    test('a ramp is a ramp; reps and floats are not', () => {
        expect(isRamp(workout().intervals[2])).toBe(true);
        expect(isRamp({steps: [{duration: 30, power: 1.2}, {duration: 30, power: 0.6}, {duration: 30, power: 1.2}]})).toBe(false);
        expect(isRamp({steps: [{duration: 600, power: 0.6}]})).toBe(false);
        // in a ramp, wherever the rider is, it finishes and then holds
        expect(extendInterval(workout(), 2, 60, 10).workout.intervals[2].steps[59].duration).toBe(70);
    });
});
