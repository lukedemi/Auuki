/**
 * @jest-environment jsdom
 */
// The beeps on an auto-started ride (Dec 14, 2026): every beep of the ride
// fired into a suspended audio context, because the page was never tapped.
import { xf } from '../src/functions.js';
import { Sound } from '../src/sound.js';
import { cueText } from '../src/workouts/zwo.js';

class FakeContext extends EventTarget {
    constructor() { super(); this.state = FakeContext.allowed ? 'running' : 'suspended'; this.currentTime = 0; this.destination = {}; FakeContext.made.push(this); }
    resume() {
        if(!FakeContext.allowed) return new Promise(() => {});
        this.state = 'running'; this.dispatchEvent(new Event('statechange')); return Promise.resolve();
    }
    suspend() { this.state = 'suspended'; FakeContext.suspends += 1; return Promise.resolve(); }
    createGain() { return {gain: {setTargetAtTime() {}, setValueAtTime() {}}, connect: (x) => x}; }
}
FakeContext.made = []; FakeContext.allowed = false; FakeContext.suspends = 0;

class FakeOsc {
    constructor() { this.frequency = {setValueAtTime() {}}; FakeOsc.made.push(this); this.stopped = 0; }
    connect(g) { return g; } start() {} stop() { this.stopped += 1; }
}
FakeOsc.made = [];

describe('Sound on a ride nobody tapped', () => {
    let sound, blocked, beeps;
    beforeEach(() => {
        jest.useFakeTimers();
        global.AudioContext = FakeContext;
        global.OscillatorNode = FakeOsc;
        FakeContext.made = []; FakeContext.allowed = false; FakeContext.suspends = 0; FakeOsc.made = [];
        blocked = []; beeps = [];
        xf.sub('sound:blocked', (b) => blocked.push(b));
        xf.sub('sound:beep', (b) => beeps.push(b));
        sound = Sound({volume: 50});
        sound.start();
    });
    afterEach(() => { sound.stop(); jest.useRealTimers(); });

    test('an auto-started ride says the sound is blocked, and a tap clears it', () => {
        xf.dispatch('watch:started');
        jest.advanceTimersByTime(500);
        expect(blocked.at(-1)).toBe(true);
        xf.dispatch('watch:beep', 'interval');
        expect(beeps.at(-1).state).toBe('suspended');

        FakeContext.allowed = true;
        window.dispatchEvent(new Event('pointerup'));
        expect(blocked.at(-1)).toBe(false);
        xf.dispatch('watch:beep', 'interval');
        expect(beeps.at(-1).state).toBe('running');
    });

    test('a pause stops the countdown but never suspends the context', () => {
        FakeContext.allowed = true;
        xf.dispatch('watch:started');
        jest.advanceTimersByTime(500);
        expect(blocked.at(-1)).toBe(false);
        xf.dispatch('watch:beep', 'interval');
        xf.dispatch('watch:paused');
        expect(FakeContext.suspends).toBe(0);
        expect(FakeOsc.made.at(-1).stopped).toBeGreaterThan(0);
    });

    test('no banner off a ride, or at volume 0', () => {
        xf.dispatch('watch:started');
        jest.advanceTimersByTime(500);
        expect(blocked.at(-1)).toBe(true);
        xf.dispatch('watch:stopped');
        expect(blocked.at(-1)).toBe(false);
        xf.dispatch('watch:started');
        xf.dispatch('db:volume', 50); // the first is the stored value
        xf.dispatch('db:volume', 0);
        jest.advanceTimersByTime(500);
        expect(blocked.at(-1)).toBe(false);
    });
});

describe('cueText', () => {
    test('drops the repeat count intervals.icu glues onto a set header', () => {
        expect(cueText('Set 1 — overs at 310 W\n4x')).toBe('Set 1 — overs at 310 W');
        expect(cueText('Under')).toBe('Under');
        expect(cueText('Breathe\nthen go')).toBe('Breathe · then go');
        expect(cueText('3x')).toBe('');
        expect(cueText('Press lap Cool-down lap')).toBe('Cool-down lap');
        expect(cueText('Press lap')).toBe('');
        expect(cueText('Rep 1 — smooth, seated,')).toBe('Rep 1 — smooth, seated');
        expect(cueText('Press lap Easy to the start of rep 1 — press LAP there')).toBe('Easy to the start of rep 1 — press LAP there');
    });
});
