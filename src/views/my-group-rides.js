//
// The group rides you're hosting, at the top of the home screen (rider,
// Dec 1, 2026: "your future rides should show up clearly near the top of the
// screen so you don't lose them and can still enter them easily or grab the
// code"). One row each, until the ride is over: when it starts (or that the
// lobby is open), Copy link for the riders, Open to go in as the host.
//
// From the server (GET /api/host/rides): every ride you host that isn't over,
// on any device you're signed in on (the household, or Strava). A ride just
// made here shows at once from this browser's own copy (rememberHosted), and
// one opened from a host link is picked up from its own entry too. A ride the
// host ended early drops off once the server says so.
//

import { xf } from '../functions.js';
import { rideLink } from '../group/group.js';
import { FLAVOR } from '../flavor.js';
import strava from '../models/strava-direct.js';

export const HOSTED_KEY = 'group:hosted';
const AFTER_MS = 2 * 3600 * 1000;     // a ride stays listed through its cool-down

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));

function read(storage) {
    try { return JSON.parse(storage.getItem(HOSTED_KEY) ?? '[]') || []; } catch(_) { return []; }
}

export function rememberHosted(ride, storage = globalThis.localStorage) {
    const list = read(storage).filter((r) => r.id !== ride.id);
    list.push(ride);
    try { storage.setItem(HOSTED_KEY, JSON.stringify(list)); } catch(_) {}
}

// the server's list, kept with this browser's so it shows at once next load
export function mergeHosted(rides = [], storage = globalThis.localStorage) {
    const byId = new Map(read(storage).map((r) => [r.id, r]));
    for(const r of rides) byId.set(r.id, {...byId.get(r.id), ...r});
    try { storage.setItem(HOSTED_KEY, JSON.stringify([...byId.values()])); } catch(_) {}
}

// GET /api/host/rides: the household's own copy signs in by itself; on the
// public site only a Strava rider has rides to ask for
export async function fetchHosted({fetchImpl = (...a) => fetch(...a)} = {}) {
    const headers = {};
    if(FLAVOR === 'public') {
        if(!strava.isConnected()) return null;
        headers.authorization = `Bearer ${await strava.token()}`;
    }
    // redirect: manual, so a guest copy behind the household login just gets nothing
    const res = await fetchImpl('/api/host/rides', {headers, redirect: 'manual'});
    if(!res.ok) return null;
    return (await res.json())?.rides ?? null;
}

// every hosted ride this browser knows, not yet over, soonest first
export function hostedRides(storage = globalThis.localStorage, now = Date.now()) {
    const byId = new Map(read(storage).map((r) => [r.id, r]));
    // rides opened as the host before this list existed
    for(let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        const m = /^group:([a-z2-9]{10})$/.exec(k ?? '');
        if(!m || byId.has(m[1])) continue;
        try {
            const v = JSON.parse(storage.getItem(k));
            if(v?.hostKey && v?.key && v?.ride?.startAt) {
                byId.set(m[1], {id: m[1], joinKey: v.key, hostKey: v.hostKey, title: v.ride.title, startAt: v.ride.startAt, durationS: v.ride.durationS});
            }
        } catch(_) {}
    }
    return [...byId.values()]
        .filter((r) => !r.closed && r.startAt + (r.durationS ?? 0) * 1000 + AFTER_MS > now)
        .sort((a, b) => a.startAt - b.startAt);
}

export function whenText(r, now = Date.now()) {
    const s = Math.round((r.startAt - now) / 1000);
    const end = r.startAt + (r.durationS ?? 0) * 1000;
    if(now >= end) return 'Cool-down: riders are still on';
    if(s <= 0) return 'Under way';
    if(s <= 15 * 60) return `Lobby open · starts in ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
    const d = new Date(r.startAt);
    const today = new Date(now);
    const tomorrow = new Date(now + 86400000);
    const day = d.toDateString() === today.toDateString() ? 'Today'
        : d.toDateString() === tomorrow.toDateString() ? 'Tomorrow'
        : d.toLocaleDateString([], {weekday: 'short', month: 'short', day: 'numeric'});
    const time = d.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'});
    const h = Math.floor(s / 3600), m = Math.round((s % 3600) / 60);
    const inText = s < 36 * 3600 ? ` · in ${h ? `${h} h ` : ''}${m} min` : '';
    return `${day} ${time}${inText}`;
}

const style = `
my-group-rides { display: none; margin: 0 0 18px; }
my-group-rides.on { display: block; }
my-group-rides .mg--head { font-size: 12px; letter-spacing: .09em; text-transform: uppercase; color: var(--gray, #8f96a3); font-weight: 600; margin: 0 2px 8px; }
my-group-rides .mg--row { display: flex; align-items: center; gap: 14px; flex-wrap: wrap; padding: 12px 16px; border-radius: 14px; margin-bottom: 8px;
    background: linear-gradient(90deg, rgba(50,138,255,.16), rgba(50,138,255,.05)); border: 1px solid rgba(50,138,255,.35); }
my-group-rides .mg--row.live { background: linear-gradient(90deg, rgba(63,208,138,.2), rgba(63,208,138,.06)); border-color: rgba(63,208,138,.5); }
my-group-rides .mg--what { flex: 1 1 240px; min-width: 0; }
my-group-rides .mg--title { font-size: 17px; font-weight: 700; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
my-group-rides .mg--when { font-size: 14px; opacity: .8; margin-top: 2px; font-variant-numeric: tabular-nums; }
my-group-rides .mg--acts { display: flex; gap: 8px; flex: none; }
my-group-rides button { font: 600 14px/1 system-ui, sans-serif; padding: 9px 14px; border-radius: 10px; cursor: pointer; border: 1px solid rgba(255,255,255,.25);
    background: transparent; color: var(--foreground-color, #eee); }
my-group-rides button.mg--open { background: #328AFF; border-color: transparent; color: #fff; }
my-group-rides .live button.mg--open { background: var(--zone-green, #3fd08a); color: #0d1a12; }
`;

class MyGroupRides extends HTMLElement {
    connectedCallback() {
        if(!document.getElementById('my-group-rides-style')) {
            const el = document.createElement('style');
            el.id = 'my-group-rides-style';
            el.textContent = style;
            document.head.appendChild(el);
        }
        this.abort = new AbortController();
        const signal = {signal: this.abort.signal};
        this.checked = new Set();
        this.groupMode = false;
        xf.sub('group:hosted', () => this.render(), signal);
        xf.sub('strava:connected', () => this.refresh(), signal);
        xf.sub('db:groupMode', (on) => { this.groupMode = !!on; this.render(); }, signal);
        this.addEventListener('click', (e) => this.onClick(e), signal);
        this.timer = setInterval(() => this.render(), 1000);
        this.poll = setInterval(() => this.refresh(), 60000);
        this.render();
        this.refresh();
    }
    // the server's list of your rides, from any device you made them on
    async refresh() {
        try {
            const rides = await fetchHosted();
            if(rides) { mergeHosted(rides); this.render(); }
        } catch(_) {}
    }
    disconnectedCallback() {
        this.abort.abort();
        clearInterval(this.timer);
        clearInterval(this.poll);
    }
    guestLink(r) {
        return rideLink(r.guestOrigin || location.origin, r.id, r.joinKey);
    }
    async onClick(e) {
        const btn = e.target.closest('button');
        const r = this.rides?.find((x) => x.id === btn?.closest('[data-id]')?.dataset.id);
        if(!btn || !r) return;
        if(btn.dataset.act === 'open') location.href = rideLink(location.origin, r.id, r.joinKey, r.hostKey);
        if(btn.dataset.act === 'copy') {
            const link = this.guestLink(r);
            try { await navigator.clipboard.writeText(link); } catch(_) { prompt('The link for your riders:', link); }
            btn.textContent = 'Copied';
            setTimeout(() => { btn.textContent = 'Copy link'; }, 2000);
        }
    }
    // a ride the host ended early comes off the list (asked once per ride)
    async check(r) {
        if(this.checked.has(r.id)) return;
        this.checked.add(r.id);
        try {
            const res = await fetch(`/api/group/${r.id}`, {headers: {'X-Join-Key': r.joinKey}});
            const body = await res.json();
            if(res.status === 404 || body?.closed) {
                rememberHosted({...r, closed: body?.closed ?? Date.now()});
                this.render();
            }
        } catch(_) {}
    }
    render() {
        this.rides = this.groupMode ? [] : hostedRides();
        this.classList.toggle('on', this.rides.length > 0);
        if(!this.rides.length) { if(this.innerHTML) this.innerHTML = ''; return; }
        const now = Date.now();
        const rows = this.rides.map((r) => {
            const live = now >= r.startAt - 15 * 60 * 1000;
            return `<div class="mg--row${live ? ' live' : ''}" data-id="${esc(r.id)}">
                <div class="mg--what"><div class="mg--title">${esc(r.title || 'Group ride')}</div><div class="mg--when">${esc(whenText(r, now))}</div></div>
                <div class="mg--acts"><button type="button" data-act="copy">Copy link</button><button type="button" class="mg--open" data-act="open">${live ? 'Join now' : 'Open'}</button></div>
            </div>`;
        }).join('');
        const html = `<div class="mg--head">Your group ride${this.rides.length > 1 ? 's' : ''}</div>${rows}`;
        // a re-render every second only touches the countdowns
        if(this.dataset.ids === this.rides.map((r) => `${r.id}:${now >= r.startAt - 900000}`).join()) {
            this.querySelectorAll('.mg--row').forEach((row, i) => { row.querySelector('.mg--when').textContent = whenText(this.rides[i], now); });
        } else {
            this.innerHTML = html;
            this.dataset.ids = this.rides.map((r) => `${r.id}:${now >= r.startAt - 900000}`).join();
        }
        this.rides.forEach((r) => this.check(r));
    }
}

customElements.define('my-group-rides', MyGroupRides);
