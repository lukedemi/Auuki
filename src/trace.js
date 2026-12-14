//
// Ride traces, sent home (this fork, Nov 13, 2026; rider: "being able to
// send debug traces back somewhere so we can debug what's happening live";
// Dec 11, 2026: "so detailed … that I can talk directly to my coach … They
// should be able to see my heart rate, everything").
//
// Every page load is a session. Rows, batched to /api/telemetry every 10 s
// (functions/api/telemetry.js, D1 `auuki`), read with scripts/traces.mjs or
// lukedemi/bikes tools/infergno.py (the coach's report):
//
//   state  once a second while the timer runs, every 5 s otherwise: power,
//          heart rate and the R-R intervals since the last row (for HRV),
//          cadence, the workout target and what the trainer was sent, the
//          power-match ratio, mode, intensity, where in the workout (block,
//          step, time left in each), the workout's own status, virtual speed
//          and distance, pedal balance, SmO2 / tHb and core temperature when
//          those sensors are on
//   event  the ride's plan at its start (every step: duration, watts, cadence),
//          each step as it begins, devices connecting, dropping and
//          reconnecting, the watch starting, pausing and stopping, mode and
//          intensity changes, power-match corrections, the lap stopwatch, the
//          room (temperature, humidity, CO2, fans), the ride saved and
//          restored, and the end screen's name, RPE, feel and notes
//   log / warn / error   the console, and uncaught errors with their stack
//   mark   window.trace.mark('…'), or the debug panel's mark button
//
// Who may send: the browser proves it with its Strava token (the server keeps
// only the athletes it lists), or on the household site through Access. It
// used to need the household sign-in on infergno.com, which lapses without a
// word; when it did, rides stopped sending (Dec 2026). A refused rider stops
// collecting for a day. Settings > Send Debug Traces turns it off. Nothing is
// kept if the post fails beyond the last 3000 rows.
//

import { xf } from './functions.js';
import { uuid } from './storage/uuid.js';
import { flags, FLAVOR } from './flavor.js';
import { isHousehold, whenHousehold } from './household.js';
import * as strava from './models/strava-direct.js';

const FLUSH_MS  = 10000;
const MAX_BUF   = 3000;
const LOG_CAP   = 40;        // console rows per second, beyond which they are counted, not kept
const ENDPOINT  = './api/telemetry';
const OLD_ENDPOINT = './api/trace';   // Access, for a household browser with no Strava
const ROOM_MS   = 55000;
const DENIED_KEY = 'infergno:telemetry:denied';
const DENIED_MS = 24 * 3600 * 1000;
const PLAN_CHUNK = 150;      // steps per plan row (rows are capped at 8000 characters)

const BLE = ['controllable', 'powerMeter', 'heartRateMonitor', 'speedCadenceSensor', 'smo2', 'coreTemp', 'openBikeControl'];

const r1 = (v) => (typeof v === 'number' && Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);

// a step's target in watts, as the app sets it (models.js ftp.toAbsolute)
export function watts(p, ftp) {
    if(typeof p !== 'number' || !Number.isFinite(p)) return null;
    return p < 9 ? Math.round((Math.round(p * 100) / 100) * (ftp ?? 0)) : Math.round(p);
}

// the workout as compact steps: [block, step, seconds, watts, cadence, slope]
export function planSteps(workout, ftp) {
    const out = [];
    (workout?.intervals ?? []).forEach((iv, i) => (iv?.steps ?? []).forEach((s, j) => {
        out.push([i, j, num(s?.duration), watts(s?.power, ftp), num(s?.cadence), num(s?.slope)]);
    }));
    return out;
}

function storage() { try { return globalThis.localStorage; } catch(e) { return undefined; } }
function deniedRecently(now = Date.now()) {
    const at = Number(storage()?.getItem(DENIED_KEY) ?? 0);
    return at > 0 && now - at < DENIED_MS;
}

function Trace(args = {}) {
    const session = (args.session ?? uuid()).replace(/[^A-Za-z0-9_{}-]/g, '');
    const started = Date.now();
    const now = args.now ?? (() => Date.now());
    const fetcher = args.fetch ?? ((...a) => globalThis.fetch(...a));
    const auth = args.auth ?? (async () => (strava.isConnected() ? strava.token() : null));
    let enabled = true;
    let denied = false;
    let buf = [];
    let version = '';
    let failures = 0;
    let timer;
    let lastAuth = null;
    let lastRoom = 0;
    let logWindow = {at: 0, n: 0, dropped: 0};
    let workout = null;
    let ftp = null, weight = null;
    let rr = [];
    const devices = {};

    const st = {power: 0, hr: 0, cad: 0, target: 0, sent: null, ratio: null, mode: null, status: 'stopped', wstatus: null,
        elapsed: 0, lap: null, step: null, ii: null, si: null, intensity: 100, bal: null,
        spd: null, dist: null, ctarget: null, smo2: null, thb: null, core: null, skin: null};

    function push(kind, data) {
        if(!enabled) return;
        buf.push({ts: now(), kind, data});
        if(buf.length > MAX_BUF) buf.splice(0, buf.length - MAX_BUF);
    }

    function event(name, data = {}) { push('event', {...data, name}); }
    function mark(text = '') { push('mark', {text: String(text)}); flush(); }

    function state() {
        const row = {...st};
        if(rr.length) row.rr = rr;
        rr = [];
        push('state', row);
    }

    // the plan, once a ride starts (fresh or restored after a reload)
    function plan() {
        const steps = planSteps(workout, ftp);
        const meta = workout?.meta ?? {};
        event('ride:start', {workout: meta.name ?? null, category: meta.category ?? null,
            description: typeof meta.description === 'string' ? meta.description.slice(0, 1500) : null,
            id: workout?.id ?? null, ftp, weight, intensity: st.intensity, elapsed: st.elapsed, steps: steps.length,
            seconds: steps.reduce((a, s) => a + (s[2] ?? 0), 0), devices: {...devices}});
        const parts = Math.ceil(steps.length / PLAN_CHUNK);
        for(let k = 0; k < parts; k++) {
            event('ride:plan', {part: k + 1, of: parts, steps: steps.slice(k * PLAN_CHUNK, (k + 1) * PLAN_CHUNK)});
        }
    }

    function stepBegins() {
        if(st.status !== 'started' || st.ii === null || st.si === null) return;
        const s = workout?.intervals?.[st.ii]?.steps?.[st.si];
        if(!s) return;
        event('step', {ii: st.ii, si: st.si, seconds: num(s.duration), watts: watts(s.power, ftp), cadence: num(s.cadence), slope: num(s.slope), elapsed: st.elapsed});
    }

    // ---------------------------------------------------------------- console

    function text(args) {
        return args.map((a) => {
            if(typeof a === 'string') return a;
            if(a instanceof Error) return `${a.name}: ${a.message}`;
            try { return JSON.stringify(a); } catch(e) { return String(a); }
        }).join(' ').slice(0, 2000);
    }

    function wrapConsole() {
        for(const [method, kind] of [['log', 'log'], ['info', 'log'], ['warn', 'warn'], ['error', 'error']]) {
            const original = console[method]?.bind(console);
            if(!original) continue;
            console[method] = (...a) => {
                original(...a);
                try {
                    const line = text(a);
                    // IndexedDB chatter is one line per write
                    if(kind === 'log' && /^:idb /.test(line)) return;
                    const sec = Math.floor(now() / 1000);
                    if(logWindow.at !== sec) {
                        if(logWindow.dropped) push('warn', {text: `trace: ${logWindow.dropped} console lines dropped in one second`});
                        logWindow = {at: sec, n: 0, dropped: 0};
                    }
                    if(++logWindow.n > LOG_CAP) { logWindow.dropped++; return; }
                    push(kind, {text: line});
                } catch(e) {}
            };
        }
        window.addEventListener('error', (e) => push('error', {
            text: e.message, source: e.filename, line: e.lineno, col: e.colno, stack: e.error?.stack?.slice(0, 3000),
        }));
        window.addEventListener('unhandledrejection', (e) => push('error', {
            text: `unhandled rejection: ${e.reason?.message ?? String(e.reason)}`, stack: e.reason?.stack?.slice(0, 3000),
        }));
    }

    // ---------------------------------------------------------------- the app

    function subscribe() {
        xf.sub('db:sources', (s) => {
            const next = (s ?? {}).traces ?? true;
            if(next !== enabled) { enabled = true; event('traces', {on: next}); flush(); }
            enabled = next && !denied;
        });

        xf.sub('db:power1s',     (v) => st.power = v);
        xf.sub('db:heartRate',   (v) => st.hr = v);
        xf.sub('rrInterval',     (v) => { if(Array.isArray(v)) for(const s of v) if(s > 0) rr.push(Math.round(s * 1000)); if(rr.length > 60) rr.splice(0, rr.length - 60); });
        xf.sub('db:cadence',     (v) => st.cad = v);
        xf.sub('db:balance',     (v) => st.bal = v);
        xf.sub('db:powerTarget', (v) => st.target = v);
        xf.sub('db:cadenceTarget', (v) => st.ctarget = v || null);
        xf.sub('db:speedVirtual', (v) => st.spd = r1(v));
        xf.sub('db:distance',    (v) => st.dist = num(v) === null ? null : Math.round(v));
        xf.sub('db:smo2',        (v) => st.smo2 = r1(v) || null);
        xf.sub('db:thb',         (v) => st.thb = num(v) ? Math.round(v * 100) / 100 : null);
        xf.sub('db:coreBodyTemperature', (v) => st.core = r1(v) || null);
        xf.sub('db:skinTemperature',     (v) => st.skin = r1(v) || null);
        xf.sub('db:lapTime',     (v) => st.lap = num(v));
        xf.sub('db:stepTime',    (v) => st.step = num(v));
        xf.sub('db:intervalIndex', (v) => { st.ii = num(v); });
        xf.sub('db:stepIndex',   (v) => { st.si = num(v); stepBegins(); });
        xf.sub('db:workoutStatus', (v) => { if(v !== st.wstatus) event('workout:status', {status: v, elapsed: st.elapsed}); st.wstatus = v; });
        xf.sub('db:workout',     (w) => workout = w);
        xf.sub('db:ftp',         (v) => ftp = num(v));
        xf.sub('db:weight',      (v) => weight = num(v));
        xf.sub('trainer:powerTarget', (v) => st.sent = v);
        xf.sub('powerMatch:status', (s) => st.ratio = s?.active ? Math.round(s.ratio * 10000) / 10000 : null);
        xf.sub('db:mode', (m) => { if(m !== st.mode) event('mode', {mode: m}); st.mode = m; });
        xf.sub('watch:elapsed', (t) => { st.elapsed = t; if(st.status === 'started' && t > 0) state(); });
        // what the app already held when this started (a household check can come late)
        xf.reg('trace:read', (x, db) => {
            if(!db) return;
            workout = db.workout ?? workout; ftp = num(db.ftp) ?? ftp; weight = num(db.weight) ?? weight;
            st.intensity = db.intensity ?? st.intensity; st.mode = db.mode ?? st.mode;
            st.ii = num(db.intervalIndex); st.si = num(db.stepIndex); st.wstatus = db.workoutStatus ?? st.wstatus;
        });
        xf.dispatch('trace:read');

        for(const s of ['started', 'paused', 'stopped']) {
            xf.sub(`watch:${s}`, () => {
                const was = st.status;
                st.status = s;
                event(`watch:${s}`, {elapsed: st.elapsed});
                if(s === 'started' && was === 'stopped') { xf.dispatch('trace:read'); plan(); }
                if(s === 'stopped') flush();
            });
        }
        for(const id of BLE) {
            const key = `ble:${id}`;
            for(const what of ['connecting', 'connected', 'disconnected']) {
                xf.sub(`${key}:${what}`, () => event(`${key}:${what}`));
            }
            xf.sub(`${key}:name`, (name) => { if(name && name !== '--') { devices[id] = name; event(`${key}:name`, {device: name}); } });
        }
        xf.sub('ble:reconnect', (r) => event('ble:reconnect', r));
        xf.sub('db:intensity', (v) => { if(v !== st.intensity) event('intensity', {from: st.intensity, to: v, elapsed: st.elapsed}); st.intensity = v; });
        xf.sub('sound:beep', (r) => event('beep', r));
        let blocked = null;
        xf.sub('sound:blocked', (b) => { if(b !== blocked) { blocked = b; event('sound:blocked', {blocked: b, elapsed: st.elapsed}); } });
        xf.sub('interval:extended', (r) => event('interval:extended', r));
        xf.sub('stopwatch:lap', (r) => event('stopwatch:lap', {...r, elapsed: st.elapsed}));
        xf.sub('room:update', (r) => event('room', {temp: r?.temp_f, hum: r?.humidity, co2: r?.co2,
            front: r?.fans?.front?.on, frontW: r?.fans?.front?.w, rear: r?.fans?.rear?.on, rearW: r?.fans?.rear?.w}));
        xf.sub('powerMatch:debug', (r) => {
            if(r && r.event) event('powerMatch', {what: r.event, target: r.target, sent: r.sent, ratio: r.ratio,
                trainer: r.trainer, meter: r.meter, steady: r.steady, calm: r.calm});
        });
        xf.sub('session:restored', (r) => event('session:restored', r));
        xf.sub('session:backup:error', (e) => event('session:backup:error', {error: e}));
        let backups = 0;
        xf.sub('session:backup', (r) => { if(++backups % 4 === 1) event('session:backup', r); });
        xf.sub('activity:save:success', () => event('activity:saved'));
        xf.sub('activity:save:fail', () => event('activity:save:fail'));
        xf.sub('activity:uploading', (r) => event('upload', {service: r?.service, ride: r?.id}));
        // the end screen: name, RPE, feel, notes, as the rider leaves them
        xf.sub('ride:rated', (r) => { event('ride:rated', r); flush(); });
    }

    // ---------------------------------------------------------------- sending

    function payload(rows, extra = {}) {
        return JSON.stringify({session, meta: {ua: navigator.userAgent, version, started}, rows, ...extra});
    }

    // where to send, and as whom: the Strava token if there is one
    async function route() {
        let token = null;
        try { token = await auth(); } catch(e) { token = null; }
        if(token) { lastAuth = token; return {url: ENDPOINT, auth: token}; }
        if(FLAVOR === 'home') return {url: ENDPOINT};
        if(isHousehold()) return {url: OLD_ENDPOINT};
        return null;
    }

    function refuse() {
        denied = true;
        enabled = false;
        buf = [];
        try { storage()?.setItem(DENIED_KEY, String(Date.now())); } catch(e) {}
    }

    async function flush() {
        if(!buf.length || denied) return;
        const to = await route();
        if(!to) return;   // nobody to send as yet (Strava may connect later)
        const rows = buf;
        buf = [];
        const room = to.auth && now() - lastRoom > ROOM_MS;
        try {
            const r = await fetcher(to.url, {method: 'POST', headers: {'content-type': 'application/json'},
                body: payload(rows, {...(to.auth ? {auth: to.auth} : {}), ...(room ? {room: true} : {})}),
                keepalive: rows.length < 200, credentials: 'same-origin'});
            if(r.status === 403 && to.url === ENDPOINT && to.auth) { refuse(); return; }
            if(!r.ok) throw new Error(`HTTP ${r.status}`);
            failures = 0;
            if(room) lastRoom = now();
            const body = await r.json?.().catch(() => null);
            if(body?.room) xf.dispatch('telemetry:room', body.room);
        } catch(e) {
            failures++;
            buf = rows.concat(buf);
            if(buf.length > MAX_BUF) buf.splice(0, buf.length - MAX_BUF);
        }
    }

    // a closing tab gets one last try (no headers on a beacon: the token rides in the body)
    function beacon() {
        if(!buf.length || denied || !navigator.sendBeacon) return;
        const rows = buf.slice(-500);
        const url = lastAuth ? ENDPOINT : FLAVOR === 'home' ? ENDPOINT : isHousehold() ? OLD_ENDPOINT : null;
        if(!url) return;
        if(navigator.sendBeacon(url, new Blob([payload(rows, lastAuth ? {auth: lastAuth} : {})], {type: 'application/json'}))) buf = [];
    }

    let running = false;
    function start() {
        if(running) return;
        running = true;
        wrapConsole();
        subscribe();
        fetch('./version.json', {cache: 'no-store'}).then((r) => r.ok ? r.json() : {}).then((v) => {
            version = [v.sha, v.built].filter(Boolean).join(' ');
        }).catch(() => {});
        event('page:load', {url: location.pathname + location.search, bluetooth: 'bluetooth' in navigator,
            getDevices: typeof navigator.bluetooth?.getDevices === 'function',
            watchAdvertisements: typeof globalThis.BluetoothDevice?.prototype?.watchAdvertisements === 'function',
            screen: `${screen?.width}x${screen?.height}`});
        timer = setInterval(() => {
            // every 5 s of state when the timer is not running
            if(st.status !== 'started' && Math.floor(now() / 1000) % 5 === 0) state();
        }, 1000);
        setInterval(() => { if(!failures || failures % 6 === 0 || buf.length > 500) flush(); else failures++; }, FLUSH_MS);
        document.addEventListener('visibilitychange', () => {
            if(document.visibilityState === 'hidden') { event('page:hidden'); beacon(); }
            else event('page:visible');
        });
        window.addEventListener('pagehide', () => { event('page:hide'); beacon(); });
    }

    return Object.freeze({start, flush, mark, event, session, buffer: () => buf, payload, state, plan,
        _sub: subscribe, isDenied: () => denied});
}

const trace = Trace();
if(flags.traces && typeof window !== 'undefined' && typeof document !== 'undefined' && typeof fetch === 'function' && !globalThis.__AUUKI_NO_TRACE__) {
    const go = () => { trace.start(); window.trace = trace; };
    // a rider whose Strava is connected (the server decides whether it keeps
    // them), the household site, or a household browser on the public one
    if(!deniedRecently()) {
        if(FLAVOR === 'home' || strava.isConnected()) go();
        else xf.sub('strava:connected', go);
    }
    whenHousehold(go);
}

export default trace;
export { Trace };
