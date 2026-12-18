//
// Where each ridden second sits on the workout graph (rider, Dec 18, 2026:
// "the bottom chart, the red line on it, was skipped forward as if it were
// following the total time I'd been in the app … We need to make sure that
// bottom one is snapped to the right spot").
//
// The graph placed a second by the ride clock, t seconds from the workout's
// start, so anything that parted the two moved the lines off the bars: a
// reload that counted the strap's R-R records as seconds (live-samples.js),
// a workout loaded mid-ride, a +5 min. Each live second carries the step it
// was ridden in (live-samples.js iv / st), so it goes there: a run of
// seconds in one step ends at the step's end when the step finished, and
// the step now running ends where the clock says it is (its time left).
// Seconds without a step (a reloaded ride, a free ride) keep the clock.
//
// rows: [{t, iv, st, …}]; workout: {intervals: [{duration, steps: [{duration}]}]};
// now: {iv, st, stepLeft, running} -> [{pos: workout seconds, row}]
//

export function stepStarts(workout) {
    const out = [];
    let acc = 0;
    for(const iv of workout?.intervals ?? []) {
        const steps = [];
        let s = acc;
        for(const st of iv.steps ?? []) { steps.push({start: s, dur: Number(st.duration) || 0}); s += Number(st.duration) || 0; }
        out.push(steps);
        acc += Number(iv.duration) || (s - acc);
    }
    return out;
}

export function placeSamples(rows = [], workout, now = {}) {
    const starts = stepStarts(workout);
    const step = (iv, st) => starts[iv]?.[st];
    const out = [];
    let i = 0;
    while(i < rows.length) {
        const r = rows[i];
        const s = (r.iv >= 0 && r.st >= 0) ? step(r.iv, r.st) : null;
        if(!s) { out.push({pos: r.t, row: r}); i++; continue; }
        let j = i;
        while(j + 1 < rows.length && rows[j + 1].iv === r.iv && rows[j + 1].st === r.st) j++;
        const n = j - i + 1;
        const current = j === rows.length - 1 && now.running && now.iv === r.iv && now.st === r.st;
        // the run's last second: the step's end, or where the step now is
        const end = current ? Math.max(0, s.dur - (Number(now.stepLeft) || 0)) : s.dur;
        for(let k = 0; k < n; k++) {
            const sec = Math.min(s.dur, Math.max(0, end - (n - 1 - k)));
            out.push({pos: s.start + sec, row: rows[i + k]});
        }
        i = j + 1;
    }
    return out;
}
