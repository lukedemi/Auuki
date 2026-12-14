import { exists, xf } from './functions.js';

const notes = [
    {}, // 0
    {}, // 1
    {}, // 2
    {c: 130.81, 'c#': 138.59, d: 146.83, 'd#': 155.56, e: 164.81, f: 174.61,
     'f#': 185.00, g: 196.00, 'g#': 207.65, a: 220.00, 'a#': 233.08, b: 246.94}, // 3

    {c: 261.63, 'c#': 277.18, d: 293.66, 'd#': 311.13, e: 329.63, f: 349.23,
     'f#': 369.99, g: 392.00, 'g#': 415.30, a: 440.00, 'a#': 466.16, b: 493.88, }, // 4

    {c: 523.25, 'c#': 554.37, d: 587.33, 'd#': 622.25, e: 659.25, f: 698.46,
     'f#': 739.99, g: 783.99, 'g#': 830.61, a: 880.00, 'a#': 932.33, b: 987.77}, // 5
];

function Sound(args) {
    let vibrate = false;
    let volume  = args.volume ?? 0;
    let audioContext;
    let oscillator;
    let abortController;

    // Chrome will not play audio from a context made without a tap, and an
    // auto-started ride has no tap: so the context is made, or woken, on the
    // first touch or key press anywhere (this fork, Nov 13, 2026).
    function unlock() {
        try {
            const ctx = context();
            if(ctx.state === 'suspended') ctx.resume().then(report, () => {});
        } catch(e) {
            console.warn(':sound :unlock :error', e);
        }
    }

    // a short blip when the volume changes, so its level is heard
    function blip() {
        if(!exists(audioContext) || volume <= 0) return;
        const time = audioContext.currentTime;
        const osc = new OscillatorNode(audioContext, {type: 'triangle', frequency: notes[5].c});
        const gain = audioContext.createGain();
        gain.gain.setValueAtTime(volume / 100, time);
        gain.gain.setTargetAtTime(0, time + 0.12, 0.01);
        osc.connect(gain).connect(audioContext.destination);
        osc.start(time);
        osc.stop(time + 0.2);
    }

    // Chrome lets a page make sound only after a tap or key press on it,
    // and an auto-started ride (devices reconnected on load, the workout
    // starting on the first pedal stroke) has neither: on Dec 14, 2026 every
    // beep of the ride fired into a suspended context and nothing was heard
    // (rider: "the volume isn't working"). So while a ride is under way and
    // the sound cannot play, sound:blocked puts a banner on the ride screen
    // (views/sound-unlock.js) until the first tap or key press opens it.
    let riding = false;
    function running() {
        return exists(audioContext) && audioContext.state === 'running';
    }
    function report() {
        xf.dispatch('sound:blocked', riding && volume > 0 && !running());
    }
    function context() {
        if(!exists(audioContext)) {
            audioContext = new AudioContext();
            audioContext.addEventListener('statechange', report);
        }
        return audioContext;
    }
    // resume() never settles without a gesture, so the answer is the state
    // a moment later, not the promise
    function wake() {
        try {
            const ctx = context();
            if(ctx.state === 'suspended') ctx.resume().catch(() => {});
        } catch(e) {
            console.warn(':sound :wake :error', e);
        }
        setTimeout(report, 400);
    }

    function start() {
        abortController = new AbortController();
        let signal = { signal: abortController.signal };

        for(const type of ['pointerdown', 'pointerup', 'touchend', 'click', 'keydown']) {
            window.addEventListener(type, unlock, {capture: true, passive: true, signal: abortController.signal});
        }

        let first = true;
        xf.sub(`db:volume`, x => {
            volume = x;
            report();
            if(first) { first = false; return; }
            unlock();
            blip();
        }, signal);

        xf.sub('watch:started', _ => {
            riding = true;
            wake();
        }, signal);

        xf.sub('watch:stopped', _ => {
            riding = false;
            report();
        }, signal);

        xf.sub('watch:beep', _ => {
            if(!exists(audioContext) || audioContext.state === 'suspended') wake();
            xf.dispatch('sound:beep', {
                volume,
                state: audioContext?.state ?? 'none',
                activated: globalThis.navigator?.userActivation?.hasBeenActive ?? null,
            });
            if(!exists(audioContext) || volume <= 0) return;
            interval();
        }, signal);

        // a pause cuts the countdown short; the context itself stays awake,
        // since waking it again needs a gesture a pedal stroke is not
        xf.sub('watch:paused', _ => {
            try { oscillator?.stop(); } catch(e) {}
        }, signal);
    }

    function stop() {
        abortController.abort();
    }

    // one standart triange wave,
    // gain is turned up and down to produce beeps,
    function interval() {
        const options = {
            type: 'triangle',
        };
        oscillator = new OscillatorNode(audioContext, options);
        const gainNode = audioContext.createGain();

        const high = volume / 100;
        const low = 0;
        const time = audioContext.currentTime;

        gainNode.gain.setTargetAtTime(low,  time, 0);
        gainNode.gain.setTargetAtTime(high, time+0.84, 0.001);
        gainNode.gain.setTargetAtTime(low,  time+1.00, 0.001);
        gainNode.gain.setTargetAtTime(high, time+1.84, 0.001);
        gainNode.gain.setTargetAtTime(low,  time+2.00, 0.001);
        gainNode.gain.setTargetAtTime(high, time+2.84, 0.001);
        gainNode.gain.setTargetAtTime(low,  time+3.00, 0.001);
        gainNode.gain.setTargetAtTime(high, time+3.84, 0.001);
        gainNode.gain.setTargetAtTime(low,  time+4.00, 0.001);

        oscillator.frequency.setValueAtTime(notes[5].c, time);
        oscillator.frequency.setValueAtTime(notes[5].a, time+3.74);

        oscillator.connect(gainNode).connect(audioContext.destination);

        oscillator.start(time);
        oscillator.stop(time + 4.15);
    }

    // 2 canceling sine waves,
    // and gain is turned up and down on the first one to produce beeps
    function customWaveInterval() {
        const n     = 2;
        const waves = [
            {real: new Float32Array(n), imag: new Float32Array(n)},
            {real: new Float32Array(n), imag: new Float32Array(n)},
        ];

        waves[0].real[0] = 0;
        waves[0].imag[0] = 0;
        waves[0].real[1] = 1;
        waves[0].imag[1] = 0;

        waves[1].real[0] = 0;
        waves[1].imag[0] = 0;
        waves[1].real[1] = -1;
        waves[1].imag[1] = 0;

        const wave1 = audioContext.createPeriodicWave(waves[0].real, waves[0].imag);
        const wave2 = audioContext.createPeriodicWave(waves[1].real, waves[1].imag);

        let osc1 = new OscillatorNode(audioContext, {});
        let osc2 = new OscillatorNode(audioContext, {});
        osc1.setPeriodicWave(wave1);
        osc2.setPeriodicWave(wave2);

        const gainNode1 = audioContext.createGain();
        const gainNode2 = audioContext.createGain();

        const high = 1;
        const low  = 0;
        const fade = 0.015;
        const time = audioContext.currentTime;

        gainNode1.gain.setTargetAtTime(low,  time+0.84, fade);
        gainNode1.gain.setTargetAtTime(high, time+1.00, fade);
        gainNode1.gain.setTargetAtTime(low,  time+1.84, fade);
        gainNode1.gain.setTargetAtTime(high, time+2.00, fade);
        gainNode1.gain.setTargetAtTime(low,  time+2.84, fade);
        gainNode1.gain.setTargetAtTime(high, time+3.00, fade);
        gainNode1.gain.setTargetAtTime(low,  time+3.84, fade);
        gainNode1.gain.setTargetAtTime(low,  time+4.00, fade);
        gainNode2.gain.setTargetAtTime(low,  time+4.00, fade);

        osc1.frequency.setValueAtTime(notes[4].c, time);
        osc1.frequency.setValueAtTime(notes[4].a, time+3.84);
        osc2.frequency.setValueAtTime(notes[4].c, time);
        osc2.frequency.setValueAtTime(notes[4].a, time+3.84);

        osc1.connect(gainNode1).connect(audioContext.destination);
        osc2.connect(gainNode2).connect(audioContext.destination);

        osc1.start(time);
        osc1.stop(time + 4.15);

        osc2.start(time);
        osc2.stop(time + 4.15);
    }

    return Object.freeze({
        start,
        stop,
        interval,
    });
}

export { Sound };
