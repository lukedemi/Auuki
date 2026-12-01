//
// Group rides on screen (group/group.js; doc/group-ride.md):
//
//   <group-join>    the join screen a ride's link opens on: the ride, the
//                   countdown, your name, Join. Also says when a ride is over.
//   <group-panel>   during the ride, in place of the live chart: the phase
//                   and the clock, everyone's video and numbers, the group
//                   chart, mic / camera / leave.
//   <group-create>  on the Workouts page: host a group ride of the workout
//                   that's loaded, at a time, and copy its link.
//
// Per rider: watts and heart rate, big; their name; their Workout % if
// they've changed it.
//

import { xf } from '../functions.js';
import { status } from '../group/riders.js';
import { tileLayout } from '../group/layout.js';
import { rememberHosted } from './my-group-rides.js';
import { rideLink } from '../group/group.js';
import { FLAVOR } from '../flavor.js';
import { isHousehold } from '../household.js';
import strava from '../models/strava-direct.js';
import connectButton from 'url:../images/connections/strava/btn_strava_connect_with_orange.svg';


const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

export function clockText(s) {
    s = Math.max(0, Math.round(s));
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), x = s % 60;
    return h ? `${h}:${String(m).padStart(2, '0')}:${String(x).padStart(2, '0')}` : `${m}:${String(x).padStart(2, '0')}`;
}


function injectStyle(id, css) {
    if(document.getElementById(id)) return;
    const el = document.createElement('style');
    el.id = id;
    el.textContent = css;
    document.head.appendChild(el);
}

// ---------------------------------------------------------------- join ----

const joinStyle = `
group-join { position: fixed; inset: 0; z-index: 9990; display: none; align-items: center; justify-content: center;
    background: rgba(0,0,0,.72); font: 16px/1.45 system-ui, sans-serif; color: #eee; }
group-join.on { display: flex; }
group-join .gj--card { width: min(440px, calc(100vw - 32px)); background: var(--dark, #28272D); border-radius: 12px;
    padding: 22px 22px 18px; box-shadow: 0 8px 40px rgba(0,0,0,.6); box-sizing: border-box; }
group-join h2 { margin: 0 0 4px; font-size: 1.35em; }
group-join .gj--meta { opacity: .75; margin-bottom: 14px; }
group-join .gj--count { font-size: 2.4em; font-variant-numeric: tabular-nums; font-weight: 700; margin: 4px 0 12px; }
group-join label { display: block; margin: 10px 0 4px; opacity: .8; font-size: .9em; }
group-join input[type=text] { width: 100%; box-sizing: border-box; font: inherit; padding: 9px 10px; border-radius: 8px;
    border: 1px solid #555; background: #1b1b1f; color: inherit; }
group-join .gj--check { display: flex; gap: 8px; align-items: center; margin-top: 10px; opacity: .9; }
group-join .gj--check label { margin: 0; font-size: 1em; opacity: 1; }
group-join button { font: inherit; margin-top: 16px; width: 100%; padding: 11px; border-radius: 8px; border: 0;
    background: var(--zone-green, #57C057); color: #111; font-weight: 700; cursor: pointer; }
group-join button:disabled { opacity: .45; cursor: default; }
group-join .gj--error { color: #ff8a8a; margin-top: 10px; min-height: 1.2em; }
group-join .gj--note { opacity: .6; font-size: .85em; margin-top: 12px; }
`;

class GroupJoin extends HTMLElement {
    connectedCallback() {
        injectStyle('group-join-style', joinStyle);
        this.abort = new AbortController();
        const signal = {signal: this.abort.signal};
        this.ride = null;
        this.opensAt = null;
        xf.sub('group:ride', (r) => { this.ride = r; this.render(); }, signal);
        xf.sub('group:stage', (s) => this.onStage(s), signal);
        this.timer = setInterval(() => this.updateCount(), 500);
    }
    disconnectedCallback() {
        this.abort.abort();
        clearInterval(this.timer);
    }
    onStage({stage, error, opensAt, left}) {
        this.stage = stage;
        this.error = error ?? null;
        if(opensAt) this.opensAt = opensAt;
        // leaving on purpose needs no screen; the end screen is up
        this.classList.toggle('on', stage === 'join' || (stage === 'ended' && !!error && !left));
        this.render();
    }
    render() {
        if(!this.classList.contains('on')) return;
        const r = this.ride;
        if(this.stage === 'ended') {
            this.innerHTML = `<div class="gj--card"><h2>${esc(r?.title ?? 'Group ride')}</h2>
                <div class="gj--error">${esc(this.error)}</div>
                <button type="button" class="gj--close">OK</button></div>`;
            this.querySelector('.gj--close').addEventListener('click', () => this.classList.remove('on'));
            return;
        }
        const start = r ? new Date(r.startAt) : null;
        const mins = r ? Math.round(r.durationS / 60) : 0;
        this.innerHTML = `<div class="gj--card">
            <h2>${esc(r?.title ?? 'Group ride')}</h2>
            <div class="gj--meta">${esc(r?.workout?.meta?.name ?? '')} · ${mins} min · ${start ? start.toLocaleString([], {weekday: 'short', hour: 'numeric', minute: '2-digit'}) : ''}</div>
            <div class="gj--count"></div>
            <label for="gj-name">Your name</label>
            <input type="text" id="gj-name" maxlength="32" autocomplete="nickname" value="${esc(r?.name ?? '')}">
            <button type="button" class="gj--go">Join</button>
            <div class="gj--error">${esc(this.error ?? '')}</div>
            <div class="gj--note">You join muted with your camera on. Connect your trainer and heart-rate strap any time.</div>
        </div>`;
        const $name = this.querySelector('#gj-name');
        const go = () => {
            const name = $name.value.trim();
            if(!name) { $name.focus(); return; }
            this.querySelector('.gj--go').disabled = true;
            xf.dispatch('ui:group:join', {name});
        };
        this.querySelector('.gj--go').addEventListener('click', go);
        $name.addEventListener('keydown', (e) => { if(e.key === 'Enter') go(); });
        this.updateCount();
    }
    updateCount() {
        const $c = this.querySelector('.gj--count');
        if(!$c || !this.ride) return;
        const now = window.group?.clock?.now() ?? Date.now();
        const opens = this.ride.startAt - this.ride.lobbyS * 1000;
        const $go = this.querySelector('.gj--go');
        if(now < opens) {
            $c.textContent = `Lobby opens in ${clockText((opens - now) / 1000)}`;
            if($go) $go.disabled = true;
            this.wasClosed = true;
        } else {
            if(this.wasClosed && $go) { $go.disabled = false; this.wasClosed = false; }
            const s = (this.ride.startAt - now) / 1000;
            $c.textContent = s > 0 ? `Starts in ${clockText(s)}` : (s > -this.ride.durationS ? 'Under way — join in' : 'Cool-down');
        }
    }
}
customElements.define('group-join', GroupJoin);

// --------------------------------------------------------------- panel ----

const panelStyle = `
group-panel { position: absolute; inset: 0; z-index: 3; display: none; flex-direction: column; gap: 6px;
    padding: 8px; box-sizing: border-box; background: var(--background-color, #28272D);
    font: 14px/1.3 system-ui, sans-serif; color: var(--foreground-color, #eee); }
body.group-mode group-panel { display: flex; }
body.group-mode #graph-power live-chart, body.group-mode #graph-power room-status { visibility: hidden; }
/* the group's clock starts the workout: no pedal-to-start countdown */
body.group-mode auto-start-counter { display: none !important; }
group-panel .gp--grid { flex: 1; min-height: 0; display: flex; flex-wrap: wrap; gap: 8px; align-content: center; justify-content: center; }
group-panel .gp--grid > .gp--tile { flex: none; width: var(--gp-w, 320px); height: var(--gp-h, 180px); }
group-panel .gp--tile { --rc: #6b7280; position: relative; border-radius: 10px; overflow: hidden; min-height: 0;
    background: radial-gradient(ellipse at 50% 46%, color-mix(in srgb, var(--rc) 22%, #121214), #0d0d0f 72%); }
group-panel .gp--tile.me { outline: 2px solid color-mix(in srgb, var(--rc) 80%, transparent); outline-offset: -2px; }
group-panel .gp--tile.speaking { outline: 3px solid var(--zone-green, #57C057); outline-offset: -3px; }
group-panel .gp--tile video { position: absolute; inset: 0; width: 100%; height: 100%; object-fit: cover; }
group-panel .gp--avatar { position: absolute; inset: 0; display: flex; align-items: center; justify-content: center; }
group-panel .gp--avatar span { display: flex; align-items: center; justify-content: center; height: min(40%, 6.5em); aspect-ratio: 1;
    border-radius: 50%; font-size: clamp(1.4em, 3vw, 3em); font-weight: 700; color: var(--rc);
    background: color-mix(in srgb, var(--rc) 16%, transparent); border: 2px solid color-mix(in srgb, var(--rc) 70%, transparent); }
group-panel .gp--tile.has-video .gp--avatar { display: none; }
group-panel .gp--over { position: absolute; inset: 0; display: flex; flex-direction: column; justify-content: space-between;
    background: linear-gradient(rgba(0,0,0,.5), transparent 32%, transparent 62%, rgba(0,0,0,.6)); }
group-panel .gp--top, group-panel .gp--bottom { display: flex; justify-content: space-between; align-items: center; gap: 8px; padding: 6px 10px; }
group-panel .gp--num { font-size: clamp(1.7em, 2.6vw, 2.6em); font-weight: 800; font-variant-numeric: tabular-nums; line-height: 1; white-space: nowrap; }
group-panel .gp--num small { font-size: .42em; font-weight: 600; opacity: .8; margin-left: 3px; }
group-panel .gp--hr { color: #ff5a5f; }
group-panel .gp--name { font-size: clamp(1.15em, 1.5vw, 1.5em); font-weight: 700; flex: 1; min-width: 0;
    white-space: nowrap; overflow: hidden; text-overflow: ellipsis; text-shadow: 0 1px 3px rgba(0,0,0,.6); }
group-panel .gp--name em { font-style: normal; font-weight: 500; opacity: .7; font-size: .8em; }
group-panel .gp--badge { font-size: .85em; padding: 1px 7px; border-radius: 6px; background: rgba(255,255,255,.18); white-space: nowrap; }
group-panel .gp--badge:empty, group-panel .gp--int:empty { display: none; }
group-panel .gp--int { font-weight: 700; font-variant-numeric: tabular-nums; padding: 2px 8px; border-radius: 6px;
    background: rgba(255,255,255,.16); white-space: nowrap; }
group-panel .gp--tile.stale .gp--top, group-panel .gp--tile.reconnecting .gp--top, group-panel .gp--tile.gone .gp--top { opacity: .35; }
group-panel .gp--bar { flex: none; display: flex; align-items: center; justify-content: flex-end; gap: 8px; min-height: 30px; }
group-panel .gp--conn { margin-right: auto; display: flex; align-items: center; gap: 7px; opacity: .75; font-size: .95em; }
group-panel .gp--conn i { width: 9px; height: 9px; border-radius: 50%; background: var(--zone-green, #57C057); }
group-panel .gp--conn.reconnecting i, group-panel .gp--conn.connecting i { background: var(--zone-yellow, #F8C73A); }
group-panel .gp--conn.ended i { background: var(--zone-red, #FE340B); }
group-panel button { font: inherit; color: inherit; background: transparent; border: 1px solid var(--border-color, #555);
    border-radius: 7px; padding: 4px 11px; cursor: pointer; white-space: nowrap; }
group-panel button.off { opacity: .5; text-decoration: line-through; }
group-panel button.live { background: var(--zone-red, #FE340B); border-color: transparent; color: #fff; }
group-panel button[hidden] { display: none; }
`;

const PALETTE = ['#328AFF', '#F8C73A', '#57C057', '#FF663A', '#44A5AB', '#c084fc', '#f472b6', '#a3e635', '#38bdf8', '#fb7185'];

// a rider's Workout %, shown only when they've changed it from 100
export function intensityText(int) {
    return Number.isFinite(int) && int > 0 && Math.round(int) !== 100 ? `${Math.round(int)}%` : '';
}

// Each rider: video (or their initial, in their colour), watts top left and
// heart rate top right at the same size, their name bottom left, and their
// Workout % bottom right only if they've moved it off 100. The buttons sit
// in one row under the tiles; the interval is in the lap section
// (lap-heading.js). Rider, Dec 1, 2026: "too much going on".
class GroupPanel extends HTMLElement {
    connectedCallback() {
        injectStyle('group-panel-style', panelStyle);
        this.abort = new AbortController();
        const signal = {signal: this.abort.signal};
        this.tiles = new Map();
        this.media = null;
        this.mediaState = {available: false};
        this.speaker = null;
        this.innerHTML = `
            <div class="gp--grid"></div>
            <div class="gp--bar">
                <span class="gp--conn"><i></i><span class="gp--connlabel">Group ride</span></span>
                <button type="button" class="gp--micbtn" title="Microphone (M)" hidden>🎤 Muted</button>
                <button type="button" class="gp--cambtn" title="Camera" hidden>📷</button>
                <button type="button" class="gp--close-btn" hidden title="End the ride for everyone">End ride</button>
                <button type="button" class="gp--leave">Leave</button>
            </div>`;
        this.$conn = this.querySelector('.gp--conn');
        this.$connLabel = this.querySelector('.gp--connlabel');
        this.$grid = this.querySelector('.gp--grid');
        this.$mic = this.querySelector('.gp--micbtn');
        this.$cam = this.querySelector('.gp--cambtn');
        this.$close = this.querySelector('.gp--close-btn');

        this.$mic.addEventListener('click', () => this.toggleMic(), signal);
        this.$cam.addEventListener('click', () => xf.dispatch('ui:group:cam', !this.mediaState.cam), signal);
        this.querySelector('.gp--leave').addEventListener('click', () => {
            if(confirm('Leave the group ride? This ends and saves your ride.')) xf.dispatch('ui:group:leave');
        }, signal);
        this.$close.addEventListener('click', () => {
            if(confirm('End the ride for everyone?')) xf.dispatch('ui:group:close');
        }, signal);
        window.addEventListener('keydown', (e) => {
            if(e.code !== 'KeyM' || !document.body.classList.contains('group-mode')) return;
            if(['INPUT', 'TEXTAREA', 'SELECT'].includes(e.target?.tagName) || e.ctrlKey || e.metaKey || e.altKey) return;
            this.toggleMic();
        }, signal);

        xf.sub('db:groupMode', (on) => document.body.classList.toggle('group-mode', !!on), signal);
        xf.sub('group:ride', (r) => { this.ride = r; this.onConn(this.connState); }, signal);
        xf.sub('group:stage', (s) => { if(s.stage === 'riding') { this.isHost = !!s.host; this.$close.hidden = !this.isHost; } }, signal);
        xf.sub('group:conn', (s) => this.onConn(s), signal);
        xf.sub('group:riders', (r) => { this.riders = r; this.schedule(); }, signal);
        xf.sub('group:media', (m) => this.onMedia(m), signal);
        xf.sub('group:speaker', (id) => { this.speaker = id; this.schedule(); }, signal);
        this.ro = new ResizeObserver(() => this.schedule());
        this.ro.observe(this);
    }
    disconnectedCallback() {
        this.abort.abort();
        this.ro?.disconnect();
    }
    toggleMic() {
        if(this.mediaState.available) xf.dispatch('ui:group:mic', !this.mediaState.mic);
    }
    onConn(s) {
        this.connState = s;
        this.$conn.className = `gp--conn ${s ?? ''}`;
        this.$connLabel.textContent = s === 'reconnecting' ? 'Reconnecting…' : s === 'connecting' ? 'Connecting…' : (this.ride?.title ?? 'Group ride');
    }
    onMedia(m) {
        this.mediaState = m ?? {available: false};
        this.media = window.group?.media?.() ?? null;
        const on = !!this.mediaState.available;
        this.$mic.hidden = !on;
        this.$cam.hidden = !on;
        if(on) {
            this.$mic.textContent = this.mediaState.mic ? '🎤 Live' : '🎤 Muted';
            this.$mic.classList.toggle('live', !!this.mediaState.mic);
            this.$cam.classList.toggle('off', !this.mediaState.cam);
        }
        this.schedule();
    }
    schedule() {
        if(this.frame) return;
        this.frame = requestAnimationFrame(() => { this.frame = null; this.render(); });
    }

    tile(r) {
        let t = this.tiles.get(r.id);
        if(t) return t;
        const el = document.createElement('div');
        el.className = 'gp--tile';
        el.innerHTML = `<video autoplay playsinline muted></video><div class="gp--avatar"></div>
            <div class="gp--over">
                <div class="gp--top"><div class="gp--num gp--w"></div><div class="gp--num gp--hr"></div></div>
                <div class="gp--bottom"><span class="gp--name"></span><span class="gp--badge"></span><span class="gp--int" title="Their Workout %"></span></div>
            </div>`;
        t = {
            el, video: el.querySelector('video'), avatar: el.querySelector('.gp--avatar'),
            w: el.querySelector('.gp--w'), hr: el.querySelector('.gp--hr'),
            name: el.querySelector('.gp--name'), badge: el.querySelector('.gp--badge'), int: el.querySelector('.gp--int'),
        };
        this.tiles.set(r.id, t);
        return t;
    }

    render() {
        if(!this.riders || !document.body.classList.contains('group-mode')) return;
        const list = this.riders.list().filter((r) => r.connected || r.me || this.riders.age(r) < 60);
        // tiles the shape of a camera's picture (rider, Dec 1, 2026), as
        // big as the space allows: the column count that gives the largest
        const {cols, w, h} = tileLayout(this.$grid.getBoundingClientRect(), list.length);
        this.$grid.style.setProperty('--gp-cols', cols);
        this.$grid.style.setProperty('--gp-w', `${w}px`);
        this.$grid.style.setProperty('--gp-h', `${h}px`);

        const ids = new Set(list.map((r) => r.id));
        for(const [id, t] of this.tiles) if(!ids.has(id)) { t.el.remove(); this.tiles.delete(id); }
        list.forEach((r, i) => {
            const t = this.tile(r);
            if(this.$grid.children[i] !== t.el) this.$grid.insertBefore(t.el, this.$grid.children[i] ?? null);
            t.el.style.setProperty('--rc', PALETTE[i % PALETTE.length]);
            this.renderTile(r, t);
        });
    }

    renderTile(r, t) {
        const st = status(this.riders, r);
        const s = r.latest ?? {};
        t.el.className = `gp--tile ${st}${r.me ? ' me' : ''}${this.speaker && this.speaker === r.id ? ' speaking' : ''}`;
        const hasVideo = this.media ? this.media.attach(r.id, t.video) && this.media.hasVideo(r.id) : false;
        t.el.classList.toggle('has-video', !!hasVideo);
        const initial = (r.name || '?').trim().slice(0, 1).toUpperCase();
        if(t.avatar.textContent !== initial) t.avatar.innerHTML = `<span>${esc(initial)}</span>`;
        const mic = this.media?.isOn(r.id) ? '🎤 ' : '';
        t.name.innerHTML = `${mic}${esc(r.name || 'Rider')}${r.me ? ' <em>(you)</em>' : ''}`;
        t.badge.textContent = {paused: 'paused', coasting: 'coasting', stale: '…', reconnecting: 'reconnecting', gone: 'left'}[st] ?? '';
        t.int.textContent = intensityText(s.int);

        // 3 s average, as the main power number feels on a trainer
        const last3 = r.history.slice(-3).map((x) => x[1]).filter((x) => x !== null);
        const w3 = last3.length ? Math.round(last3.reduce((a, b) => a + b, 0) / last3.length) : (s.w ?? null);
        t.w.innerHTML = w3 === null ? '--' : `${w3}<small>W</small>`;
        t.hr.textContent = s.hr ? `♥ ${s.hr}` : '';
    }
}
customElements.define('group-panel', GroupPanel);

// -------------------------------------------------------------- create ----

const createStyle = `
group-create { display: block; margin: 12px 16px 4px; font: 15px/1.45 system-ui, sans-serif; }
group-create .gc--box { border: 1px solid var(--border-color, #555); border-radius: 10px; padding: 12px 14px; }
group-create h2 { margin: 0 0 4px; font-size: 1.1em; }
group-create .gc--row { display: flex; flex-wrap: wrap; gap: 10px; align-items: end; margin-top: 8px; }
group-create label { display: flex; flex-direction: column; gap: 3px; font-size: .85em; opacity: .9; }
group-create input { font: inherit; padding: 6px 8px; border-radius: 6px; border: 1px solid #555; background: transparent; color: inherit; }
group-create input[type=text] { width: min(260px, 70vw); }
group-create button { font: inherit; padding: 7px 14px; border-radius: 6px; border: 0; cursor: pointer;
    background: var(--zone-green, #57C057); color: #111; font-weight: 700; }
group-create button.gc--secondary { background: transparent; color: inherit; border: 1px solid #555; font-weight: 500; }
group-create input.gc--link { width: min(520px, 90vw); font-size: .85em; }
group-create .gc--msg { margin-top: 6px; min-height: 1.2em; opacity: .85; }
group-create .gc--err { color: #ff8a8a; }
`;

// the next :00 or :30 at least 20 minutes away, for the time field
export function defaultStart(now = new Date()) {
    const d = new Date(now.getTime() + 20 * 60 * 1000);
    d.setSeconds(0, 0);
    d.setMinutes(d.getMinutes() <= 30 ? (d.getMinutes() === 0 ? 0 : 30) : 60);
    return d;
}
function toLocalInput(d) {
    const p = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

class GroupCreate extends HTMLElement {
    connectedCallback() {
        injectStyle('group-create-style', createStyle);
        this.abort = new AbortController();
        this.workout = null;
        this.shown = null;    // the workout in the desktop detail pane, if any
        xf.sub('db:workout', (w) => { this.loaded = w; this.update(); }, {signal: this.abort.signal});
        xf.sub('workout-detail:shown', (w) => { this.shown = w; this.update(); }, {signal: this.abort.signal});
        this.render();
    }
    disconnectedCallback() {
        this.abort.abort();
    }
    // on desktop, the workout in the detail pane; on a phone, the loaded one
    update() {
        const next = this.shown ?? this.loaded;
        if(next === this.workout) return;
        this.workout = next;
        this.render();
    }
    render() {
        const name = this.workout?.meta?.name ?? 'the loaded workout';
        const hint = this.shown ? 'Pick another workout from the list to host that one.' : 'Load a different workout below first to host that one.';
        this.innerHTML = `<div class="gc--box">
            <h2>Group ride</h2>
            <div>Ride <b>${esc(name)}</b> together, starting at the same second, with video. ${hint}</div>
            <div class="gc--row">
                <label>Title<input type="text" class="gc--title" maxlength="80" value="${esc(name)}"></label>
                <label>Starts<input type="datetime-local" class="gc--start" value="${toLocalInput(defaultStart())}"></label>
                <button type="button" class="gc--go">Create group ride</button>
            </div>
            <div class="gc--msg"></div>
        </div>`;
        this.querySelector('.gc--go').addEventListener('click', () => this.create());
    }
    // anyone signed in with Strava may host (rider, Nov 18, 2026); the
    // household too. Anyone else is asked to sign in, right here.
    async signIn($msg) {
        $msg.className = 'gc--msg';
        $msg.innerHTML = '<div>Sign in with Strava to host a group ride.</div>';
        const cfg = await strava.config().catch(() => null);
        if(!cfg?.client_id) { $msg.innerHTML = '<div>Sign in with Strava to host a group ride (Settings → Strava).</div>'; return; }
        $msg.innerHTML = `<div>Sign in with Strava to host a group ride.</div>
            <div class="gc--row"><a class="gc--strava" href="${esc(strava.connectUrl(cfg.client_id))}"><img src="${connectButton}" alt="Connect with Strava" style="height:40px;display:block"></a></div>`;
        $msg.querySelector('.gc--strava').addEventListener('click', (e) => { e.currentTarget.href = strava.connectUrl(cfg.client_id); });
    }
    async create() {
        const $msg = this.querySelector('.gc--msg');
        const startAt = new Date(this.querySelector('.gc--start').value).getTime();
        const title = this.querySelector('.gc--title').value.trim();
        const household = FLAVOR !== 'public' || isHousehold();
        if(!household && !strava.isConnected()) return this.signIn($msg);
        $msg.className = 'gc--msg';
        $msg.textContent = 'Creating…';
        try {
            const headers = {'Content-Type': 'application/json'};
            try { headers['x-infergno-visitor'] = localStorage.getItem('infergno:visitor') ?? ''; } catch(e) {}
            if(strava.isConnected()) headers.authorization = `Bearer ${await strava.token()}`;
            const res = await fetch('/api/host/group', {
                method: 'POST', headers,
                body: JSON.stringify({title, startAt, workout: this.workout}),
            });
            const body = await res.json().catch(() => ({}));
            if(res.status === 401 && body.signIn === 'strava') return this.signIn($msg);
            if(!res.ok) throw new Error(body.error ?? `failed (${res.status})`);
            xf.dispatch('group:created', {title, startAt, workout: this.workout?.meta?.name ?? null, id: body.id});
            // listed at the top of the home screen until it's over (my-group-rides.js)
            rememberHosted({id: body.id, joinKey: body.joinKey, hostKey: body.hostKey, title: body.title ?? title,
                startAt: body.startAt ?? startAt, durationS: body.durationS, guestOrigin: body.guestOrigin || null});
            xf.dispatch('group:hosted');
            const guest = rideLink(body.guestOrigin || location.origin, body.id, body.joinKey);
            const mine = rideLink(location.origin, body.id, body.joinKey, body.hostKey);
            $msg.innerHTML = `<div>Send this link to everyone riding (they can join from 15 minutes before the start):</div>
                <div class="gc--row"><input type="text" class="gc--link" readonly value="${esc(guest)}">
                <button type="button" class="gc--copy gc--secondary">Copy link</button>
                <button type="button" class="gc--open">Go to the ride</button></div>
                <div style="opacity:.7;font-size:.85em;margin-top:4px">It's also kept at the top of your home screen until it's over, with the link. “Go to the ride” opens it as the host, who can end it for everyone.</div>`;
            const $link = $msg.querySelector('.gc--link');
            $msg.querySelector('.gc--copy').addEventListener('click', async () => {
                try { await navigator.clipboard.writeText(guest); } catch(_) { $link.select(); document.execCommand('copy'); }
                $msg.querySelector('.gc--copy').textContent = 'Copied';
            });
            $msg.querySelector('.gc--open').addEventListener('click', () => { location.href = mine; });
        } catch(err) {
            $msg.className = 'gc--msg gc--err';
            $msg.textContent = err.message;
        }
    }
}
customElements.define('group-create', GroupCreate);
