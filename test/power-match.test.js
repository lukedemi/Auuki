/**
 * @jest-environment jsdom
 */
import { xf } from '../src/functions.js';
import appPowerMatch, { PowerMatchCore, PowerMatch, settle, shouldCorrect } from '../src/power-match.js';

// the app's own instance listens to the same events; only the tests' own speak here
appPowerMatch.stop();

// feed paired 1 Hz samples: trainer and meter each second
function ride(core, {seconds, trainer, meter, t0 = 0}) {
    let t = t0;
    for(let i = 0; i < seconds; i++) {
        t = t0 + i * 1000;
        core.onTrainer(typeof trainer === 'function' ? trainer(i) : trainer, t);
        core.onMeter(typeof meter === 'function' ? meter(i) : meter, t + 200);
    }
    return t + 1000;
}

describe('PowerMatchCore', () => {

    test('passes the target through until warmed up', () => {
        const core = PowerMatchCore();
        expect(core.isReady()).toBe(false);
        expect(core.adjust(250)).toBe(250);

        ride(core, {seconds: 10, trainer: 250, meter: 240});
        expect(core.isReady()).toBe(false);
        expect(core.adjust(250)).toBe(250);
    });

    test('pedals reading 4% low: asks the trainer for more', () => {
        const core = PowerMatchCore();
        ride(core, {seconds: 120, trainer: 250, meter: 240});

        expect(core.isReady()).toBe(true);
        expect(core.ratio()).toBeCloseTo(0.96, 3);
        expect(core.adjust(250)).toBe(260);
        expect(core.adjust(207)).toBe(216);
    });

    test('pedals reading high: asks the trainer for less', () => {
        const core = PowerMatchCore();
        ride(core, {seconds: 120, trainer: 200, meter: 210});
        expect(core.adjust(300)).toBe(286);
    });

    test('the ratio is independent of the power level', () => {
        const core = PowerMatchCore();
        // intervals: 2 min at 300 / 1 min at 150, pedals 3% low throughout
        ride(core, {
            seconds: 600,
            trainer: i => (i % 180) < 120 ? 300 : 150,
            meter:   i => ((i % 180) < 120 ? 300 : 150) * 0.97,
        });
        expect(core.ratio()).toBeCloseTo(0.97, 3);
    });

    test('ignores coasting and low power', () => {
        const core = PowerMatchCore();
        ride(core, {seconds: 120, trainer: 250, meter: 240});
        const before = core.ratio();
        // stops pedalling: trainer still spins down, meter 0
        ride(core, {seconds: 60, trainer: 30, meter: 0, t0: 120000});
        expect(core.ratio()).toBe(before);
    });

    test('ignores a stale trainer reading', () => {
        const core = PowerMatchCore();
        core.onTrainer(250, 0);
        for(let i = 0; i < 60; i++) {
            core.onMeter(200, 5000 + i * 1000);
        }
        expect(core.isReady()).toBe(false);
    });

    test('clamps a ratio that can only be a fault', () => {
        const core = PowerMatchCore();
        ride(core, {seconds: 120, trainer: 250, meter: 125});
        expect(core.ratio()).toBe(0.8);
        expect(core.adjust(200)).toBe(250);
    });

    test('a zero target stays zero', () => {
        const core = PowerMatchCore();
        ride(core, {seconds: 120, trainer: 250, meter: 240});
        expect(core.adjust(0)).toBe(0);
    });

    test('reset forgets the calibration', () => {
        const core = PowerMatchCore();
        ride(core, {seconds: 120, trainer: 250, meter: 240});
        core.reset();
        expect(core.isReady()).toBe(false);
        expect(core.adjust(250)).toBe(250);
    });
});

describe('PowerMatch wiring', () => {
    let pm, clock, sent, abort;

    beforeEach(() => {
        clock = 0;
        sent = [];
        abort = new AbortController();
        // the module also starts a default instance on import; only count
        // what this one would send by comparing its own trainerTarget()
        pm = PowerMatch({now: () => clock});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push(v), {signal: abort.signal});
    });

    afterEach(() => {
        pm.stop();
        abort.abort();
    });

    function tick(seconds, trainer, meter) {
        for(let i = 0; i < seconds; i++) {
            clock += 1000;
            xf.dispatch('ble:controllable:power', trainer);
            xf.dispatch('ble:powerMeter:power', meter);
        }
    }

    test('off when the trainer is the power source', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:controllable'}});
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        tick(120, 250, 240);
        expect(pm.trainerTarget()).toBe(250);
    });

    test('on when the power meter is the source', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        expect(pm.trainerTarget()).toBe(250);
        tick(120, 250, 240);
        expect(pm.trainerTarget()).toBe(260);
        expect(sent).toContain(260);
    });

    test('respects the setting', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter', powerMatch: false}});
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        tick(120, 250, 240);
        expect(pm.trainerTarget()).toBe(250);
    });

    test('a new interval goes out already corrected', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        xf.dispatch('db:powerTarget', {powerTarget: 200});
        tick(120, 200, 192);
        sent.length = 0;
        xf.dispatch('db:powerTarget', {powerTarget: 300});
        expect(sent).toContain(313);
    });

    test('meter disconnect falls back to the raw target', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        tick(120, 250, 240);
        sent.length = 0;
        xf.dispatch('ble:powerMeter:disconnected');
        expect(sent).toContain(250);
    });

    test('logs every sample and event, and exports CSV', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        tick(20, 250, 240);
        const log = pm.log();
        expect(log.length).toBeGreaterThanOrEqual(21);
        expect(log.some(r => r.event === 'target')).toBe(true);

        const lines = pm.csv().trim().split('\n');
        expect(lines[0]).toBe('t,time,event,enabled,sim,ready,paired,ratio,target,sent,trainer,meter,emaTrainer,emaMeter,source,steady,calm,hold,makeup');
        expect(lines.length).toBe(log.length + 1);

        pm.clear();
        expect(pm.log().length).toBe(1);
    });

    test('learns while the trainer is the source, applies once switched', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:controllable'}});
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        tick(120, 250, 240);
        expect(pm.trainerTarget()).toBe(250);
        sent.length = 0;
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        expect(sent).toContain(260);
    });
});

describe('PowerMatch simulation', () => {
    let pm, clock, sent, abort;

    beforeEach(() => {
        jest.useFakeTimers();
        clock = 0;
        sent = [];
        abort = new AbortController();
        pm = PowerMatch({now: () => clock});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push(v), {signal: abort.signal});
    });

    afterEach(() => {
        pm.stop();
        abort.abort();
        jest.useRealTimers();
    });

    function run(seconds) {
        for(let i = 0; i < seconds; i++) {
            clock += 1000;
            jest.advanceTimersByTime(1000);
        }
    }

    test('the simulated meter converges on the target', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:controllable'}});
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        pm.simulate(true, {offset: 1.05});
        expect(pm.isSimulating()).toBe(true);
        run(180);

        const recent = pm.log().slice(-30).filter(r => r.event === '');
        const meter = recent.reduce((a, r) => a + r.meter, 0) / recent.length;
        expect(Math.abs(meter - 250)).toBeLessThan(4);
        expect(pm.trainerTarget()).toBeGreaterThan(234);
        expect(pm.trainerTarget()).toBeLessThan(242);

        pm.simulate(false);
        expect(pm.isSimulating()).toBe(false);
        expect(pm.trainerTarget()).toBe(250);
    });
});


describe('settling into a long interval', () => {
    test('fast for the first minute, calm by ten, in between on the way', () => {
        const start = settle(10, 286);
        expect(start).toMatchObject({k: 0, tau: 20, every: 3000, delta: 2});
        const mid = settle(330, 286);
        expect(mid.k).toBeCloseTo(0.5, 5);
        expect(mid.tau).toBeCloseTo(70, 5);
        const calm = settle(1800, 286);
        expect(calm).toMatchObject({k: 1, tau: 120, every: 30000});
        expect(calm.delta).toBeCloseTo(5.72, 2);
        expect(calm.slow).toBe(90000);
    });

    test('a calm interval lets a small gap wait, a big one less, and closes both eventually', () => {
        const calm = settle(1800, 286);
        expect(shouldCorrect(4, 10000, calm)).toBe(false);   // small, recent
        expect(shouldCorrect(4, 60000, calm)).toBe(false);   // small, still in the slow lane
        expect(shouldCorrect(4, 90000, calm)).toBe(true);    // small, eventually
        expect(shouldCorrect(8, 20000, calm)).toBe(false);   // big, not yet
        expect(shouldCorrect(8, 30000, calm)).toBe(true);    // big, after the calm interval
        expect(shouldCorrect(1, 600000, calm)).toBe(false);  // under 2 W never goes
        const start = settle(0, 286);
        expect(shouldCorrect(3, 3000, start)).toBe(true);    // a fresh interval reacts as before
    });
});

describe('PowerMatch settling, wired', () => {
    let pm, clock, sent, abort;

    beforeEach(() => {
        clock = 0;
        sent = [];
        abort = new AbortController();
        pm = PowerMatch({now: () => clock});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push([clock, v]), {signal: abort.signal});
    });

    afterEach(() => { pm.stop(); abort.abort(); });

    function tick(seconds, trainer, meter) {
        for(let i = 0; i < seconds; i++) {
            clock += 1000;
            xf.dispatch('ble:controllable:power', typeof trainer === 'function' ? trainer() : trainer);
            xf.dispatch('ble:powerMeter:power', typeof meter === 'function' ? meter() : meter);
        }
    }

    // `before` seconds at one target with the pedals 2% low, then the pedals
    // drift to 5% low for five minutes: the corrections sent in the drift
    function drift(before) {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        // already riding: the spin-up from a stop (which teaches nothing) is behind us
        xf.dispatch('db:powerTarget', {powerTarget: 200});
        tick(30, 200, 196);
        xf.dispatch('db:powerTarget', {powerTarget: 286});
        tick(before, 286, 280);
        const from = sent.length, t0 = clock;
        let reached = null;
        for(let i = 0; i < 300; i++) {
            tick(1, 286, 286 * 0.95);
            const lastSent = sent.length ? sent[sent.length - 1][1] : 0;
            if(reached == null && sent.length > from && lastSent >= 298) reached = (clock - t0) / 1000;
        }
        const corrections = sent.slice(from);
        return {corrections, target: corrections.length ? corrections[corrections.length - 1][1] : null, reached};
    }

    test('fifteen minutes into an interval, a drift is corrected calmly and still closed', () => {
        const late = drift(900);
        expect(late.corrections.length).toBeGreaterThan(0);
        const gaps = late.corrections.slice(1).map((c, i) => c[0] - late.corrections[i][0]);
        gaps.forEach(g => expect(g).toBeGreaterThanOrEqual(30000));
        expect(late.target).toBeGreaterThanOrEqual(298);   // 286 / 0.95 = 301, most of the way there
        expect(late.reached).toBeGreaterThan(120);         // and it took its time: the trainer is not chased
    });

    test('twenty seconds into an interval, the same drift is chased quickly', () => {
        const early = drift(20);
        expect(early.corrections[1][0] - early.corrections[0][0]).toBeLessThan(10000);
        expect(early.reached).toBeLessThan(60);         // what the trainer was sent, within a minute
    });

    test('the debug snapshot says how long the target has held and how calm it is', () => {
        xf.dispatch('db:powerTarget', {powerTarget: 200});
        clock += 330000;
        const s = pm.snapshot();
        expect(s.steady).toBe(330);
        expect(s.calm).toBeCloseTo(0.5, 5);
    });
});

describe('easing back in after a pause', () => {
    let pm, clock, sent, abort;

    beforeEach(() => {
        jest.useFakeTimers();
        clock = 0;
        sent = [];
        abort = new AbortController();
        pm = PowerMatch({now: () => clock});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push(v), {signal: abort.signal});
    });

    afterEach(() => { pm.stop(); abort.abort(); jest.useRealTimers(); });

    const status = (s) => xf.dispatch('db:watchStatus', {watchStatus: s});
    function run(seconds) {
        for(let i = 0; i < seconds; i++) { clock += 1000; jest.advanceTimersByTime(1000); }
    }

    test('paused, the trainer holds 100 W; resumed, it ramps to the target over 20 s', () => {
        status('started');
        run(25);
        xf.dispatch('db:powerTarget', {powerTarget: 286});
        expect(pm.trainerTarget()).toBe(286);

        status('paused');
        expect(sent[sent.length - 1]).toBe(100);
        expect(pm.isEasing()).toBe(true);

        sent.length = 0;
        status('started');
        expect(sent[0]).toBe(100);
        run(10);
        const mid = sent[sent.length - 1];
        expect(mid).toBeGreaterThan(180);
        expect(mid).toBeLessThan(205);       // halfway: 100 + 186 / 2 = 193
        run(12);
        expect(sent[sent.length - 1]).toBe(286);
        expect(pm.isEasing()).toBe(false);
    });

    test('an easy target is never raised to the floor', () => {
        status('started');
        run(25);
        xf.dispatch('db:powerTarget', {powerTarget: 80});
        status('paused');
        expect(sent[sent.length - 1]).toBe(80);
    });

    // solo (watch.js RAMPBACK_S): the climb happens with the clock stopped,
    // and the clock restarts at the target, so the chart has no dip
    test('a solo ramp-back climbs while still paused, then resumes at the target with no ease', () => {
        status('started');
        run(25);
        xf.dispatch('db:powerTarget', {powerTarget: 286});
        status('paused');
        expect(sent[sent.length - 1]).toBe(100);

        sent.length = 0;
        xf.dispatch('watch:rampback', {left: 10, total: 10});
        expect(sent[0]).toBe(100);
        run(5);
        const mid = sent[sent.length - 1];
        expect(mid).toBeGreaterThan(180);    // halfway, though the watch still says paused
        expect(mid).toBeLessThan(205);
        run(5);
        expect(sent[sent.length - 1]).toBe(286);

        xf.dispatch('watch:rampback', {left: 0, total: 10, done: true});
        sent.length = 0;
        status('started');
        expect(sent).toEqual([286]);         // straight at the target, no second ease
        expect(pm.isEasing()).toBe(false);
        run(3);
        expect(sent.every(w => w === 286)).toBe(true);
    });

    test('skipped half way: the clock restarts and the trainer goes straight to the target', () => {
        status('started');
        run(25);
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        status('paused');
        xf.dispatch('watch:rampback', {left: 10, total: 10});
        run(3);
        xf.dispatch('watch:rampback', {left: 0, total: 10, done: true});
        sent.length = 0;
        status('started');
        expect(sent[0]).toBe(250);
        expect(pm.isEasing()).toBe(false);
    });

    test('paused again during the ramp-back: back to the easy load, and the next resume eases', () => {
        status('started');
        run(25);
        xf.dispatch('db:powerTarget', {powerTarget: 280});
        status('paused');
        xf.dispatch('watch:rampback', {left: 10, total: 10});
        run(6);
        expect(sent[sent.length - 1]).toBeGreaterThan(200);
        xf.dispatch('watch:rampback', null);
        expect(sent[sent.length - 1]).toBe(100);
        run(3);
        expect(sent[sent.length - 1]).toBe(100);
        // a group ride (no ramp-back) resumes straight into the 20 s ease
        sent.length = 0;
        status('started');
        expect(sent[0]).toBe(100);
        expect(pm.isEasing()).toBe(true);
    });

    test('a ride starting from stopped also ramps in', () => {
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        sent.length = 0;
        status('started');
        expect(sent[0]).toBe(100);
        run(21);
        expect(sent[sent.length - 1]).toBe(250);
    });
});

describe('a new interval: the calibration holds, a step up ramps in', () => {
    let pm, clock, sent, abort;

    beforeEach(() => {
        jest.useFakeTimers();
        clock = 0;
        sent = [];
        abort = new AbortController();
        pm = PowerMatch({now: () => clock});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push(v), {signal: abort.signal});
    });

    afterEach(() => { pm.stop(); abort.abort(); jest.useRealTimers(); });

    function ride(seconds, trainer, meter) {
        for(let i = 0; i < seconds; i++) {
            clock += 1000;
            jest.advanceTimersByTime(1000);
            xf.dispatch('ble:controllable:power', typeof trainer === 'function' ? trainer() : trainer);
            xf.dispatch('ble:powerMeter:power', typeof meter === 'function' ? meter() : meter);
        }
    }

    test('the spin-up mismatch after a step teaches nothing, and an unannounced step up arrives over 2 s', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        xf.dispatch('db:watchStatus', {watchStatus: 'started'});
        xf.dispatch('db:powerTarget', {powerTarget: 200});
        ride(120, 208, 200);                         // pedals 4% under the trainer
        const ratio = pm.core.ratio();
        expect(ratio).toBeCloseTo(0.9615, 3);

        const before = sent[sent.length - 1];
        const goal = pm.core.adjust(300);
        sent.length = 0;
        xf.dispatch('db:powerTarget', {powerTarget: 300});
        expect(sent[0]).toBe(before);                // starts from where the trainer was
        // the first 12 s: the rider spinning up, the pedals 25% under the trainer
        ride(12, 312, 234);
        expect(pm.core.ratio()).toBeCloseTo(ratio, 6);   // held
        expect(pm.snapshot().hold).toBe(true);
        const up = sent.slice(0, 3);
        up.slice(1).forEach((v, i) => expect(v).toBeGreaterThan(up[i]));   // rising every second
        expect(up[2]).toBe(goal);                    // at 300 / ratio after 2 s
        expect(Math.max(...sent)).toBe(goal);        // and no correction chased the mismatch
        ride(10, 312, 300);
        expect(pm.snapshot().hold).toBe(false);
    });

    test('a step down lands at once, still with the hold', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        xf.dispatch('db:watchStatus', {watchStatus: 'started'});
        xf.dispatch('db:powerTarget', {powerTarget: 300});
        ride(120, 300, 300);
        sent.length = 0;
        xf.dispatch('db:powerTarget', {powerTarget: 150});
        expect(sent[0]).toBe(150);
        expect(pm.snapshot().hold).toBe(true);
    });

    test('a small change (a ramp step or a +5) does not hold', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        xf.dispatch('db:watchStatus', {watchStatus: 'started'});
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        ride(60, 250, 250);
        xf.dispatch('db:powerTarget', {powerTarget: 255});
        expect(pm.snapshot().hold).toBe(false);
    });
});

describe('a sloped warm-up, and starting from what the last ride learned', () => {
    let pm, clock, sent, abort, store;
    const memory = () => { const m = new Map(); return {get: (k) => m.get(k), set: (k, r) => m.set(k, r), m}; };

    beforeEach(() => {
        clock = 0; sent = []; abort = new AbortController();
        store = memory();
        pm = PowerMatch({now: () => clock, memory: store});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push([clock, v]), {signal: abort.signal});
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
    });
    afterEach(() => { pm.stop(); abort.abort(); });

    function tick(seconds, trainer, meter) {
        for(let i = 0; i < seconds; i++) {
            clock += 1000;
            xf.dispatch('ble:controllable:power', typeof trainer === 'function' ? trainer() : trainer);
            xf.dispatch('ble:powerMeter:power', typeof meter === 'function' ? meter() : meter);
        }
    }

    test('a ramp\'s small steps do not restart the settling', () => {
        xf.dispatch('db:powerTarget', {powerTarget: 155});
        tick(90, 155, 150);
        const steadyBefore = pm.snapshot().steady;
        // a ramp: +3 W every 10 s for two minutes
        for(let i = 1; i <= 12; i++) { xf.dispatch('db:powerTarget', {powerTarget: 155 + 3 * i}); tick(10, 155 + 3 * i, (155 + 3 * i) * 0.97); }
        expect(pm.snapshot().steady).toBeGreaterThanOrEqual(steadyBefore + 120);   // still one interval
        expect(pm.snapshot().hold).toBe(false);
        // a real step is a new interval
        xf.dispatch('db:powerTarget', {powerTarget: 250});
        expect(pm.snapshot().steady).toBe(0);
    });

    test('pedalling off from a stop: the first 10 s teach nothing', () => {
        xf.dispatch('db:powerTarget', {powerTarget: 200});
        // the flywheel's spin-up: the meter reads far above the trainer for a few seconds
        tick(9, 120, 190);
        expect(pm.core.state().emaMeter).toBeUndefined();
        tick(30, 200, 196);
        expect(pm.core.ratio()).toBeCloseTo(0.98, 2);                       // learned from the riding, not the spin-up
    });

    test('the same meter and trainer: the next ride starts from the last one\'s ratio', () => {
        xf.dispatch('ble:powerMeter:name', 'AssiomaPRO17220L');
        xf.dispatch('ble:controllable:name', 'Zwift Hub');
        xf.dispatch('db:powerTarget', {powerTarget: 220});
        tick(200, 220, 220 * 0.95);                                          // a ride long enough to be worth keeping
        xf.dispatch('watch:stopped');
        const kept = store.m.get('AssiomaPRO17220L|Zwift Hub');
        expect(kept).toBeCloseTo(0.95, 2);

        // a new ride: a fresh Power Match, the same pair named
        pm.stop(); abort.abort();
        abort = new AbortController(); sent = [];
        pm = PowerMatch({now: () => clock, memory: store});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push([clock, v]), {signal: abort.signal});
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        xf.dispatch('ble:powerMeter:name', 'AssiomaPRO17220L');
        xf.dispatch('ble:controllable:name', 'Zwift Hub');
        xf.dispatch('db:powerTarget', {powerTarget: 160});
        // corrected from the very first target, before anything is learned
        expect(sent[sent.length - 1][1]).toBe(Math.round(160 / kept));
        expect(pm.core.ratio()).toBeCloseTo(kept, 3);
    });

    test('a different trainer starts from 1', () => {
        store.set('AssiomaPRO17220L|Zwift Hub', 0.9);
        xf.dispatch('ble:powerMeter:name', 'AssiomaPRO17220L');
        xf.dispatch('ble:controllable:name', 'KICKR');
        expect(pm.core.ratio()).toBe(1);
    });
});

// Nov 26, 2026: 30 s into a 248 W interval the average was 235. The ramp now
// leads: with 2 s left of the step before a step up, the trainer climbs, and
// it is at the new target as the interval starts.
describe('the trainer leads a step up', () => {
    let pm, clock, sent, abort;
    // 60 s at 50%, 30 s at 120%, 15 s at 50%, 30 s at 120%
    const workout = {intervals: [
        {steps: [{duration: 60, power: 0.5}]},
        {steps: [{duration: 30, power: 1.2}, {duration: 15, power: 0.5}]},
        {steps: [{duration: 30, power: 1.2}]},
    ]};

    beforeEach(() => {
        jest.useFakeTimers();
        clock = 0;
        sent = [];
        abort = new AbortController();
        pm = PowerMatch({now: () => clock});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push(v), {signal: abort.signal});
        xf.dispatch('db:ftp', {ftp: 250});
        xf.dispatch('db:intensity', {intensity: 100});
        xf.dispatch('db:workout', {workout});
        xf.dispatch('db:intervalIndex', {intervalIndex: 0});
        xf.dispatch('db:stepIndex', {stepIndex: 0});
        xf.dispatch('db:watchStatus', {watchStatus: 'started'});
        run(21);                                    // past the start's ease
        xf.dispatch('db:powerTarget', {powerTarget: 125});
    });
    afterEach(() => { pm.stop(); abort.abort(); jest.useRealTimers(); });

    function run(seconds) {
        for(let i = 0; i < seconds; i++) { clock += 1000; jest.advanceTimersByTime(1000); }
    }
    const stepTime = (s) => xf.dispatch('db:stepTime', {stepTime: s});
    // the watch at a boundary (watch.js dispatchStep): the new step's time,
    // then its index, which sets its target
    function nextStep(iv, st, duration, target) {
        stepTime(duration);
        xf.dispatch('db:intervalIndex', {intervalIndex: iv});
        xf.dispatch('db:stepIndex', {stepIndex: st});
        xf.dispatch('db:powerTarget', {powerTarget: target});
    }

    test('with 2 s left the trainer climbs, and is at the target as the interval starts', () => {
        stepTime(3); run(1);
        expect(sent[sent.length - 1]).toBe(125);
        sent.length = 0;
        stepTime(2);
        expect(sent[0]).toBe(125);                  // the climb starts here
        run(1);
        stepTime(1);
        const mid = sent[sent.length - 1];
        expect(mid).toBeGreaterThan(180);           // halfway: 125 + 175 / 2
        expect(mid).toBeLessThan(240);
        run(1);
        stepTime(0);
        expect(sent[sent.length - 1]).toBe(300);    // there before the interval
        const at = sent.length;
        nextStep(1, 0, 30, 300);
        expect(sent[sent.length - 1]).toBe(300);
        run(5);
        expect(sent.slice(at).every(w => w === 300)).toBe(true);   // and stays: no second ramp
    });

    test('30/15: every rep starts at its target', () => {
        stepTime(2); run(1); stepTime(1); run(1); stepTime(0);
        nextStep(1, 0, 30, 300);
        run(28);
        stepTime(2); run(1); stepTime(1); run(1); stepTime(0);
        nextStep(1, 1, 15, 125);
        expect(sent[sent.length - 1]).toBe(125);    // a step down lands at once
        stepTime(3); run(1);
        sent.length = 0;
        stepTime(2); run(1); stepTime(1); run(1); stepTime(0);
        expect(sent[sent.length - 1]).toBe(300);
        nextStep(2, 0, 30, 300);
        expect(sent[sent.length - 1]).toBe(300);
    });

    test('a step that never comes (+5 min in the last seconds): back to this step', () => {
        stepTime(2); run(1); stepTime(1);
        expect(sent[sent.length - 1]).toBeGreaterThan(125);
        stepTime(301);                              // extended
        run(2); stepTime(300); run(1); stepTime(299);
        expect(sent[sent.length - 1]).toBe(125);
    });

    test('a skip during the lead goes to where the skip lands', () => {
        stepTime(2); run(1);
        xf.dispatch('db:powerTarget', {powerTarget: 140});   // not what was coming
        run(1);
        expect(sent[sent.length - 1]).toBe(140);
    });

    test('paused during the lead: no lead', () => {
        stepTime(2); run(1);
        xf.dispatch('db:watchStatus', {watchStatus: 'paused'});
        expect(sent[sent.length - 1]).toBe(100);
    });

    test('a step up under 30 W is not led', () => {
        xf.dispatch('db:workout', {workout: {intervals: [{steps: [{duration: 60, power: 0.5}, {duration: 60, power: 0.55}]}]}});
        sent.length = 0;
        stepTime(2); run(1); stepTime(1); run(1);
        expect(sent.every(w => w === 125)).toBe(true);
    });
});

// Nov 26, 2026: "If I get my cadence below like 20, it gets really hard ...
// I saw my cadence at 30 for a little bit there"
describe('the spiral rescue', () => {
    let pm, clock, sent, rescues, abort;
    beforeEach(() => {
        jest.useFakeTimers();
        clock = 0;
        sent = [];
        rescues = [];
        abort = new AbortController();
        pm = PowerMatch({now: () => clock});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push(v), {signal: abort.signal});
        xf.sub('powerMatch:rescue', r => rescues.push(r), {signal: abort.signal});
        xf.dispatch('db:sources', {sources: {}});
        xf.dispatch('db:workout', {workout: {meta: {name: 'Threshold 5×5 min'}, intervals: [{steps: [{duration: 600, power: 0.88}]}]}});
        xf.dispatch('db:intervalIndex', {intervalIndex: 0});
        xf.dispatch('db:stepIndex', {stepIndex: 0});
        xf.dispatch('db:watchStatus', {watchStatus: 'started'});
        run(21);
        xf.dispatch('db:powerTarget', {powerTarget: 248});
        run(16);
    });
    afterEach(() => { pm.stop(); abort.abort(); jest.useRealTimers(); });
    function run(seconds) { for(let i = 0; i < seconds; i++) { clock += 1000; jest.advanceTimersByTime(1000); } }
    function pedal(rpm, seconds) {
        for(let i = 0; i < seconds; i++) { xf.dispatch('db:cadence', {cadence: rpm}); clock += 1000; jest.advanceTimersByTime(1000); }
    }

    test('three seconds under 40 rpm drops the trainer to half, and says so', () => {
        pedal(85, 5);
        expect(sent[sent.length - 1]).toBe(248);
        pedal(32, 2);
        expect(pm.isRescuing()).toBe(false);          // a moment is not a spiral
        pedal(30, 2);
        expect(pm.isRescuing()).toBe(true);
        expect(sent[sent.length - 1]).toBe(124);
        expect(rescues[rescues.length - 1]).toMatchObject({on: true, cadence: 30, target: 248});
    });

    test('spinning back over 60 rpm for 2 s brings the target back over 8 s', () => {
        pedal(28, 4);
        expect(pm.isRescuing()).toBe(true);
        pedal(50, 3);
        expect(pm.isRescuing()).toBe(true);           // 50 is not out of it yet
        pedal(75, 3);                                 // 2 s of it: three readings a second apart
        expect(pm.isRescuing()).toBe(false);
        expect(rescues[rescues.length - 1]).toMatchObject({on: false, target: 248});
        const back = sent[sent.length - 1];
        expect(back).toBeLessThan(160);
        pedal(80, 4);
        const mid = sent[sent.length - 1];
        expect(mid).toBeGreaterThan(160);
        expect(mid).toBeLessThan(248);
        pedal(80, 5);
        expect(sent[sent.length - 1]).toBe(248);
    });

    test('never under 60 W, and a new interval during it stays let go', () => {
        xf.dispatch('db:powerTarget', {powerTarget: 100});
        pedal(25, 4);
        expect(sent[sent.length - 1]).toBe(60);
        xf.dispatch('db:powerTarget', {powerTarget: 300});
        expect(sent[sent.length - 1]).toBe(150);
    });

    test('off in Settings, it does nothing', () => {
        xf.dispatch('db:sources', {sources: {spiralRescue: false}});
        pedal(25, 6);
        expect(pm.isRescuing()).toBe(false);
        expect(sent[sent.length - 1]).toBe(248);
    });

    test('a low-cadence drill step and the ramp test are left alone', () => {
        xf.dispatch('db:workout', {workout: {meta: {name: 'Endurance 90 min · cadence drills'}, intervals: [{steps: [{duration: 600, power: 0.7, cadence: 50}]}]}});
        pedal(35, 6);
        expect(pm.isRescuing()).toBe(false);
        xf.dispatch('db:workout', {workout: {meta: {name: 'Test · ramp 1 min steps'}, intervals: [{steps: [{duration: 60, power: 1.2}]}]}});
        pedal(35, 6);
        expect(pm.isRescuing()).toBe(false);
    });

    test('stopping (cadence 0) is the pause, not a spiral; pausing ends a rescue', () => {
        pedal(0, 6);
        expect(pm.isRescuing()).toBe(false);
        pedal(30, 4);
        expect(pm.isRescuing()).toBe(true);
        xf.dispatch('db:watchStatus', {watchStatus: 'paused'});
        expect(pm.isRescuing()).toBe(false);
        expect(rescues[rescues.length - 1]).toMatchObject({on: false});
    });
});

// Dec 19, 2026: "is there a way for me to make sure the 30s vo2 intervals
// actually come in with enough watts and don't accidentally smooth off too
// much of the power at the beginning?"
describe('a short rep makes up what its start fell short', () => {
    let pm, clock, sent, abort;
    // 3 min at 50%, then 30 s at 345 W / 15 s at 141 W
    const workout = {intervals: [
        {steps: [{duration: 180, power: 0.5}]},
        {steps: [{duration: 30, power: 345 / 282}, {duration: 15, power: 0.5}]},
    ]};
    // the Dec 14 155 -> 338 W rep's first 5 s, at 345
    const sag = [351, 305, 272, 282, 289];

    beforeEach(() => {
        jest.useFakeTimers();
        clock = 0;
        sent = [];
        abort = new AbortController();
        pm = PowerMatch({now: () => clock});
        pm.start();
        xf.sub('trainer:powerTarget', v => sent.push(v), {signal: abort.signal});
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter'}});
        xf.dispatch('db:ftp', {ftp: 282});
        xf.dispatch('db:intensity', {intensity: 100});
        xf.dispatch('db:workout', {workout});
        xf.dispatch('db:intervalIndex', {intervalIndex: 0});
        xf.dispatch('db:stepIndex', {stepIndex: 0});
        xf.dispatch('db:watchStatus', {watchStatus: 'started'});
        xf.dispatch('db:powerTarget', {powerTarget: 141});
        run(21);
    });
    afterEach(() => { pm.stop(); abort.abort(); jest.useRealTimers(); });

    function run(seconds) {
        for(let i = 0; i < seconds; i++) { clock += 1000; jest.advanceTimersByTime(1000); }
    }
    const last = () => sent[sent.length - 1];
    // one second of the rep: the time left, then what the pedals did
    function second(left, power) {
        xf.dispatch('db:stepTime', {stepTime: left});
        xf.dispatch('ble:controllable:power', power);
        xf.dispatch('ble:powerMeter:power', power);
        run(1);
    }
    function startRep(duration, to) {
        xf.dispatch('db:stepTime', {stepTime: duration});
        xf.dispatch('db:intervalIndex', {intervalIndex: 1});
        xf.dispatch('db:stepIndex', {stepIndex: 0});
        xf.dispatch('db:powerTarget', {powerTarget: to});
    }
    // the rep with the sag, then the pedals following what was sent a second late
    function rideRep(profile = sag) {
        startRep(30, 345);
        const rode = [];
        for(let i = 0; i < 30; i++) {
            const w = i < profile.length ? profile[i] : last();
            rode.push(w);
            second(30 - i, w);
        }
        return rode;
    }
    const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

    test('the sag is added back and the rep averages its target', () => {
        const flat = mean(sag.concat(Array(25).fill(345)));
        expect(flat).toBeLessThan(338);              // what it cost before: ~7 W
        const rode = rideRep();
        expect(Math.max(...sent)).toBeGreaterThan(345);
        expect(Math.max(...sent)).toBeLessThanOrEqual(345 + 35);   // never past +10%
        expect(mean(rode)).toBeGreaterThan(343);
        expect(mean(rode)).toBeLessThan(348);
    });

    test('nothing owed in the last second, and the recovery lands at its own target', () => {
        rideRep();
        xf.dispatch('db:stepTime', {stepTime: 15});
        xf.dispatch('db:stepIndex', {stepIndex: 1});
        xf.dispatch('db:powerTarget', {powerTarget: 141});
        expect(last()).toBe(141);
        second(14, 200);
        expect(last()).toBe(141);
    });

    test('a kick over the target pays the shortfall down: no make-up', () => {
        rideRep([533, 395, 316, 308, 292]);
        expect(sent.every(w => w <= 345)).toBe(true);
    });

    test('a long step is not a rep', () => {
        startRep(180, 345);
        for(let i = 0; i < 10; i++) second(180 - i, 280);
        expect(sent.every(w => w <= 345)).toBe(true);
    });

    test('Settings > Rep Make-up off: the target only', () => {
        xf.dispatch('db:sources', {sources: {power: 'ble:powerMeter', repMakeup: false}});
        rideRep();
        expect(sent.every(w => w <= 345)).toBe(true);
    });

    test('paused mid-rep: the debt is dropped', () => {
        startRep(30, 345);
        for(let i = 0; i < 5; i++) second(30 - i, sag[i]);
        xf.dispatch('db:watchStatus', {watchStatus: 'paused'});
        xf.dispatch('db:watchStatus', {watchStatus: 'started'});
        run(25);
        expect(last()).toBe(345);
    });
});
