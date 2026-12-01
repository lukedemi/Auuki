//
// GET /api/host/rides — the group rides you host that aren't over yet, with
// their links, so they're at the top of Home on any device (rider, Dec 1,
// 2026: "needs to be server side - we obviously already store it";
// views/my-group-rides.js). Who's asking is checked as for creating a ride
// (host/group.js hostOf: the household's Access login, or a Strava rider);
// the Worker is told only that, in X-Host-Id.
//
import { hostOf } from './group.js';

const json = (body, status = 200) => new Response(JSON.stringify(body), {status, headers: {'content-type': 'application/json', 'cache-control': 'no-store'}});

export async function onRequestGet({request, env}) {
    if(!env.GROUP_API) return json({error: 'group rides are not set up here'}, 501);
    const host = await hostOf(request, env);
    if(!host) return json({error: 'Sign in with Strava to see the rides you host', signIn: 'strava'}, 401);
    const url = new URL(request.url);
    const res = await env.GROUP_API.fetch(new Request(`${url.origin}/api/host/rides`, {headers: {'X-Host-Id': host.id}}));
    const out = await res.json().catch(() => ({}));
    if(!res.ok) return json(out, res.status);
    // on the public site the guests ride here too (as host/group.js does)
    if(!/\.d3-mi\.com$/.test(url.hostname)) for(const r of out.rides ?? []) r.guestOrigin = url.origin;
    return json(out);
}
