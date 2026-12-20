//
// More time on an interval: the time goes on the step being ridden, and the
// interval and the workout grow with it. A ramp (a warm-up or cool-down,
// stored as short steps climbing or falling) is the exception: the time goes
// on its last step, so the ramp finishes and then holds its last power.
// A copy, so the library's workout is never changed. Used by watch.js
// (ui:interval-extend).
//
// Only the interval being ridden ever grows (rider, Dec 20, 2026: "I was in
// the middle of a 30-15 set, and I was trying to extend the float, but it
// extended every single float … it should only ever extend the current
// interval"). A repeat block (zwo IntervalsT) came out of the parser as one
// on-step and one off-step object shared by every repeat, structuredClone
// keeps that sharing, and the +5 on one float lengthened all of them. The
// interval and step written here are fresh objects, whatever the workout
// shares.
//

// short steps of one length, the power moving one way: a ramp
export function isRamp(interval) {
    const steps = interval?.steps ?? [];
    if(steps.length < 3) return false;
    const d = steps[0].duration;
    if(!steps.every((s) => s.duration === d && Number.isFinite(s.power))) return false;
    const p = steps.map((s) => s.power);
    const up = p.every((v, i) => i === 0 || v >= p[i - 1]);
    const down = p.every((v, i) => i === 0 || v <= p[i - 1]);
    return (up || down) && p[0] !== p[p.length - 1];
}

export function extendInterval(workout, intervalIndex, seconds, stepIndex = null) {
    const w = structuredClone(workout);
    const interval = w?.intervals?.[intervalIndex];
    if(!interval || !Number.isFinite(interval.duration) || !interval.steps?.length) return null;
    const last = interval.steps.length - 1;
    const current = Number.isInteger(stepIndex) && stepIndex >= 0 && stepIndex <= last ? stepIndex : last;
    const k = isRamp(interval) ? last : current;
    if(!Number.isFinite(interval.steps[k].duration)) return null;
    const steps = interval.steps.slice();
    steps[k] = {...steps[k], duration: steps[k].duration + seconds};
    w.intervals[intervalIndex] = {...interval, steps, duration: interval.duration + seconds};
    if(w.meta) w.meta = {...w.meta, duration: (w.meta.duration ?? 0) + seconds};
    return {workout: w, step: k, last};
}
