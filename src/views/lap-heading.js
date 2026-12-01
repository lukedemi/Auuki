//
// The lap section's heading (index.html #lap-section): "Lap" with no workout
// running, "Interval 3 of 7" in one, and in a group ride the group's phase
// before and after: "Starts in 4:12", "Cool-down". It took over the line
// that sat above the group ride's tiles (rider, Dec 1, 2026).
//

import { xf } from '../functions.js';

export function lapHeading({workoutStatus, intervalIndex, count, groupPhase, startsIn}) {
    if(groupPhase === 'warmup') return `Starts in ${clock(startsIn)}`;
    if(groupPhase === 'cooldown') return 'Cool-down';
    if(workoutStatus === 'started' && count > 0) return `Interval ${Math.min(intervalIndex, count - 1) + 1} of ${count}`;
    return 'Lap';
}

function clock(s) {
    s = Math.max(0, Math.round(s ?? 0));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}

class LapHeading extends HTMLElement {
    connectedCallback() {
        this.abort = new AbortController();
        const signal = {signal: this.abort.signal};
        this.state = {workoutStatus: 'stopped', intervalIndex: 0, count: 0, groupPhase: null, startsIn: 0};
        const set = (k) => (v) => { this.state[k] = v; this.render(); };
        xf.sub('db:workoutStatus', set('workoutStatus'), signal);
        xf.sub('db:intervalIndex', set('intervalIndex'), signal);
        xf.sub('db:workout', (w) => set('count')(w?.intervals?.length ?? 0), signal);
        xf.sub('db:groupMode', (on) => { if(!on) { this.state.groupPhase = null; this.render(); } }, signal);
        xf.sub('group:position', (p) => { this.state.groupPhase = p?.phase ?? null; this.state.startsIn = p?.startsIn ?? 0; this.render(); }, signal);
    }
    disconnectedCallback() {
        this.abort.abort();
    }
    render() {
        const text = lapHeading(this.state);
        if(this.textContent !== text) this.textContent = text;
    }
}

customElements.define('lap-heading', LapHeading);
