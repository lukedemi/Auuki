/**
 * @jest-environment jsdom
 */

globalThis.__AUUKI_NO_TRACE__ = true;

import { onRequestPost, sender } from '../functions/api/telemetry.js';
import { Trace, planSteps, watts } from '../src/trace.js';
import { xf } from '../src/functions.js';
import { webcrypto } from 'node:crypto';

// jsdom has no crypto.subtle; the endpoint hashes tokens with it
if(!globalThis.crypto?.subtle) Object.defineProperty(globalThis, 'crypto', {value: webcrypto, configurable: true});

global.Response = global.Response ?? class { constructor(body, init = {}) { this.body = body; this.status = init.status ?? 200; } };
const body = (r) => JSON.parse(r.body ?? '{}');

// Dec 11, 2026: traces had stopped when the household sign-in lapsed; the
// rider's own Strava token now says who is sending.
function db() {
    const stmts = [];
    return {
        stmts,
        prepare: (sql) => ({
            bind: (...a) => ({sql, a, first: async () => null}),
        }),
        batch: async (s) => { stmts.push(...s); return []; },
    };
}
const athlete = (id, name = 'Luke Demi') => async () => ({ok: true, json: async () => ({id, firstname: name.split(' ')[0], lastname: name.split(' ')[1]})});
const req = (b, {host = 'infergno.com', headers = []} = {}) => ({
    url: `https://${host}/api/telemetry`,
    headers: new Map(headers),
    json: async () => b,
});
const batch = (extra = {}) => ({session: 'sess-0001-abcd', meta: {started: 1}, rows: [{ts: 2, kind: 'state', data: {power: 200, hr: 130}}], auth: 'stravatoken123', ...extra});

describe('the telemetry endpoint', () => {
    test('a listed rider is kept, named and marked with their athlete id', async () => {
        const DB = db();
        const r = await onRequestPost({request: req(batch()), env: {DB}}, {fetcher: athlete(5485776), random: () => 1});
        expect(r.status).toBe(200);
        const s = DB.stmts.find((x) => /INSERT INTO sessions/.test(x.sql));
        expect(s.a[3]).toBe('Luke Demi (strava 5485776)');
        expect(s.a[7]).toBe(5485776);
        expect(DB.stmts.filter((x) => /INSERT INTO traces/.test(x.sql)).length).toBe(1);
    });
    test('a rider not on the list is refused, nothing written', async () => {
        const DB = db();
        const r = await onRequestPost({request: req(batch()), env: {DB}}, {fetcher: athlete(1234), random: () => 1});
        expect(r.status).toBe(403);
        // (the token cache, rider.js, is the only write)
        expect(DB.stmts.filter((x) => /sessions|traces/.test(x.sql)).length).toBe(0);
    });
    test('no token: refused; Access headers on the public site are not believed', async () => {
        const DB = db();
        const forged = req(batch({auth: undefined}), {headers: [['cf-access-authenticated-user-email', 'x@y.z'], ['cf-access-jwt-assertion', 'jwt']]});
        expect((await onRequestPost({request: forged, env: {DB}}, {random: () => 1})).status).toBe(401);
        expect(DB.stmts.length).toBe(0);
    });
    test('on the household site, Access is enough', async () => {
        const DB = db();
        const r = await onRequestPost({request: req(batch({auth: undefined}), {host: 'auuki.d3-mi.com',
            headers: [['cf-access-authenticated-user-email', 'rider@example.com'], ['cf-access-jwt-assertion', 'jwt']]}), env: {DB}}, {random: () => 1});
        expect(r.status).toBe(200);
        expect(DB.stmts[0].a[3]).toBe('rider@example.com');
    });
    test('the rider whose room it is gets the room back when asking; his dad does not', async () => {
        const ha = async (url) => url.includes('/api/template')
            ? {ok: true, text: async () => JSON.stringify({'sensor.trainer_room_temperature': ['66.2', Date.now() / 1000]})}
            : {ok: true, json: async () => ({id: 5485776, firstname: 'Luke'})};
        const env = {DB: db(), HA_URL: 'https://ha', HA_TOKEN: 't'};
        const r = await onRequestPost({request: req(batch({room: true})), env}, {fetcher: ha, random: () => 1});
        expect(body(r).room.temp_f).toBe(66.2);
        const s = await sender(req(batch()), env, batch(), {fetcher: athlete(6654389, 'Jeff Demi')});
        expect(s.athlete).toBe(6654389);
        expect(s.room).toBe(false);
    });
});

describe('the trace client', () => {
    test('a step target in watts, as the app sets it', () => {
        expect(watts(0.75, 282)).toBe(212);
        expect(watts(250, 282)).toBe(250);
        expect(planSteps({intervals: [{steps: [{duration: 300, power: 0.5}]}, {steps: [{duration: 60, power: 1.2, cadence: 95}]}]}, 200))
            .toEqual([[0, 0, 300, 100, null, null], [1, 0, 60, 240, 95, null]]);
    });

    test('state carries heart rate and the R-R intervals since the last row', () => {
        const t = Trace({session: 'test-session-rr', auth: async () => null});
        t._sub();
        xf.dispatch('rrInterval', [0.75, 0.76]);
        xf.dispatch('watch:started');
        const before = t.buffer().length;
        t.state();
        const row = t.buffer()[t.buffer().length - 1];
        expect(row.kind).toBe('state');
        expect(row.data.rr).toEqual([750, 760]);
        t.state();
        expect(t.buffer()[t.buffer().length - 1].data.rr).toBeUndefined();
        expect(t.buffer().length).toBeGreaterThan(before);
        // a fresh start sent the plan
        expect(t.buffer().some((r) => r.data?.name === 'ride:start')).toBe(true);
        xf.dispatch('watch:stopped');
    });

    test('sends as the rider with the Strava token; a refusal stops it collecting', async () => {
        const sent = [];
        const fetch = async (url, init) => { sent.push({url, body: JSON.parse(init.body)}); return {ok: false, status: 403, json: async () => ({})}; };
        const t = Trace({session: 'test-session-auth', auth: async () => 'tok-abcdefgh', fetch});
        t.event('hello');
        await t.flush();
        expect(sent[0].url).toBe('./api/telemetry');
        expect(sent[0].body.auth).toBe('tok-abcdefgh');
        expect(sent[0].body.room).toBe(true);
        expect(t.isDenied()).toBe(true);
        t.event('again');
        expect(t.buffer().length).toBe(0);
    });
});
