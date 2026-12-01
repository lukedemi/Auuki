import { pedallingThroughPause, RESUME_GRACE_S, RESUME_AFTER_S } from '../src/pause-resume.js';

// the watch's count (watch.js onPower1s): RESUME_AFTER_S readings in a row resume
function replay(readings, pausedAt = 0) {
    let n = 0, cadenceAt = 0;
    for(const [t, power, cadence] of readings) {
        if(cadence > 0) cadenceAt = t * 1000;      // as watch.js keeps it
        if(pedallingThroughPause({power, cadence, cadenceAt, pausedAt, now: t * 1000})) {
            if(++n >= RESUME_AFTER_S) return t;
        } else n = 0;
    }
    return null;
}

describe('pedalling ends a pause you set', () => {
    test('Nov 17, 13:50:34: the pedals\' held readings after a stop do not resume the ride', () => {
        // paused at 0; the pedals still reporting what they last measured, then nothing
        const held = [[1, 118, 80], [2, 118, 80], [3, 93, 79], [4, 93, 79], [5, 0, 0], [6, 0, 0], [7, 0, 0], [8, 0, 0], [9, 0, 0], [10, 0, 0], [11, 0, 0]];
        expect(replay(held)).toBe(null);
    });
    test('the first seconds of a pause never count, however hard', () => {
        for(let t = 0; t < RESUME_GRACE_S; t++) expect(pedallingThroughPause({power: 300, cadence: 95, pausedAt: 0, now: t * 1000})).toBe(false);
    });
    test('feet drifting: watts on the 100 W hold but no cadence to speak of', () => {
        const drift = Array.from({length: 20}, (_, i) => [i + 1, 85, 18]);
        expect(replay(drift)).toBe(null);
    });
    test('pedalling for real after the grace resumes after five seconds of it', () => {
        const ride = Array.from({length: 20}, (_, i) => [i + 1, 120, 85]);
        expect(replay(ride)).toBe(RESUME_GRACE_S + RESUME_AFTER_S - 1);
    });
});

describe('riding with no cadence at all', () => {
    // Dec 1, 2026: the pedals didn't connect and the trainer sent no cadence,
    // so a paused ride could never be pedalled back to life
    test('power alone resumes it', () => {
        const ride = Array.from({length: 20}, (_, i) => [i + 1, 150, 0]);
        expect(replay(ride)).toBe(RESUME_GRACE_S + RESUME_AFTER_S - 1);
    });
    test('but not on a trickle of watts', () => {
        const drift = Array.from({length: 20}, (_, i) => [i + 1, 45, 0]);
        expect(replay(drift)).toBe(null);
    });
    test('a cadence that was reporting still counts until it has been quiet a while', () => {
        // pedals reporting 18 rpm (feet drifting) until 10 s, then gone: power alone after 5 s quiet
        const r = [...Array.from({length: 10}, (_, i) => [i + 1, 90, 18]), ...Array.from({length: 20}, (_, i) => [i + 11, 90, 0])];
        expect(replay(r)).toBe(10 + 5 + RESUME_AFTER_S - 1);
    });
});
