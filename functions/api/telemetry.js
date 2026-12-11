//
// POST /api/telemetry — a ride, second by second, for the coach (rider,
// Dec 11, 2026: "I want the traces to be so detailed when they're coming
// through, at least for my rides, that I can talk directly to my coach …
// They should be able to see my heart rate, everything").
//
// The app (src/trace.js) sends a batch every ~10 s, the same rows /api/trace
// takes ({session, meta, rows}), into the same D1 tables (sessions, traces).
// What changed is how the sender is known. /api/trace trusts Cloudflare
// Access, and on infergno.com Access only covers a few paths, through a
// household sign-in that lapses without a word; when it did, every ride
// stopped sending and the coach saw the event log's bare starts and pauses.
// Here the browser proves who it is with its own Strava token (rider.js
// whoIsToken, the one it uploads with, which renews itself), and only the
// athletes in TRACE_ATHLETES are kept. Access is trusted on the household
// site alone, where every path is behind it (a header on a public path could
// be anyone's).
//
// The rider whose trainer room it is also gets the room back in the answer
// (Home Assistant, room.js readRoom) when the batch asks for it, so the room
// tile and the room's record in the traces no longer need the sign-in either.
//
// Kept: a listed rider's rides for KEEP_RIDER_MS (the coach reads back over
// a block); their console lines, and everything else, for 30 days.
// Read with scripts/traces.mjs, or lukedemi/bikes tools/infergno.py.
//
import { clean } from './trace.js';
import { whoIsToken } from './rider.js';
import { readRoom } from './room.js';

// Strava athlete ids: the rider, and his dad (traced through Access before)
export const TRACE_ATHLETES = '5485776,6654389';
export const ROOM_ATHLETE = '5485776';
export const HOUSEHOLD_HOSTS = ['auuki.d3-mi.com'];
export const KEEP_MS = 30 * 24 * 3600 * 1000;
export const KEEP_RIDER_MS = 400 * 24 * 3600 * 1000;

const json = (body, status = 200) => new Response(JSON.stringify(body), {
    status, headers: {'content-type': 'application/json', 'cache-control': 'no-store'},
});

const ids = (s) => String(s ?? '').split(',').map((x) => x.trim()).filter(Boolean);

// who sent this, and may it be kept: {who, athlete, room} or {error, status}
export async function sender(request, env, body, deps = {}) {
    const host = (() => { try { return new URL(request.url).host; } catch(e) { return ''; } })();
    const email = request.headers.get('cf-access-authenticated-user-email');
    if(HOUSEHOLD_HOSTS.includes(host) && email && request.headers.get('cf-access-jwt-assertion')) {
        return {who: email, athlete: null, room: false};
    }
    const m = /^Bearer\s+(\S+)$/i.exec(request.headers.get('authorization') ?? '');
    const token = m?.[1] ?? (typeof body?.auth === 'string' ? body.auth : null);
    if(!token) return {error: 'connect Strava first', status: 401};
    const a = await whoIsToken(token, env, deps);
    if(!a) return {error: 'Strava did not know that token', status: 401};
    if(!ids(env.TRACE_ATHLETES ?? TRACE_ATHLETES).includes(String(a.id))) return {error: 'not traced', status: 403};
    return {who: `${a.name ?? 'rider'} (strava ${a.id})`, athlete: a.id, room: ids(env.ROOM_ATHLETE ?? ROOM_ATHLETE).includes(String(a.id))};
}

export function sweep(env, now = Date.now()) {
    const short = now - KEEP_MS, long = now - KEEP_RIDER_MS;
    return [
        env.DB.prepare(`DELETE FROM traces WHERE ts < ? AND (kind IN ('log', 'warn')
            OR session NOT IN (SELECT session FROM sessions WHERE athlete IS NOT NULL))`).bind(short),
        env.DB.prepare('DELETE FROM traces WHERE ts < ?').bind(long),
        env.DB.prepare('DELETE FROM sessions WHERE (last < ? AND athlete IS NULL) OR last < ?').bind(short, long),
    ];
}

export async function onRequestPost({request, env}, deps = {}) {
    if(!env.DB) return json({error: 'no D1 binding'}, 500);
    let body;
    try { body = await request.json(); } catch(e) { return json({error: 'bad json'}, 400); }
    const s = await sender(request, env, body, deps);
    if(s.error) return json({error: s.error}, s.status);
    const c = clean(body);
    if(c.error) return json({error: c.error}, 400);

    const last = c.rows.reduce((a, r) => Math.max(a, r.ts), c.meta.started);
    const stmts = [
        env.DB.prepare(`INSERT INTO sessions (session, started, last, who, ua, version, rows, athlete) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            ON CONFLICT(session) DO UPDATE SET last = MAX(last, excluded.last), rows = rows + excluded.rows,
            who = COALESCE(NULLIF(excluded.who, ''), who), version = excluded.version, athlete = COALESCE(excluded.athlete, athlete)`)
            .bind(c.session, c.meta.started, last, s.who, c.meta.ua, c.meta.version, c.rows.length, s.athlete),
        ...c.rows.map((r) => env.DB.prepare('INSERT INTO traces (session, ts, kind, data) VALUES (?, ?, ?, ?)')
            .bind(c.session, r.ts, r.kind, r.data)),
    ];
    if((deps.random ?? Math.random)() < 0.02) stmts.push(...sweep(env));
    // the room, read alongside the batch rather than holding up its write
    const room = s.room && body.room === true ? readRoom(env, deps.fetcher).catch(() => null) : null;
    await env.DB.batch(stmts);
    const out = {ok: true, rows: c.rows.length, who: s.who};
    const r = await room;
    if(r && !r.error) out.room = r;
    return json(out);
}

export function onRequestGet() {
    return json({ok: true, hint: 'POST a ride here; read it with lukedemi/bikes tools/infergno.py'});
}
