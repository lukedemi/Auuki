//
// Session tokens and secrets for group rides.
//
// A token is `<payload>.<sig>`: base64url JSON and its HMAC-SHA256 under
// TOKEN_SECRET. Checking one needs no lookup, so a reconnect works however
// the Durable Object or D1 are doing. Join and host keys are random 128-bit
// strings; only their SHA-256 is stored.
//

const enc = new TextEncoder();

export function b64url(bytes) {
    let s = '';
    for(const b of bytes) s += String.fromCharCode(b);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
function fromB64url(str) {
    const s = atob(str.replace(/-/g, '+').replace(/_/g, '/'));
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export function randomKey(bytes = 16) {
    return b64url(crypto.getRandomValues(new Uint8Array(bytes)));
}

// short, unambiguous ids for URLs
const ALPHABET = 'abcdefghjkmnpqrstuvwxyz23456789';
export function randomId(n = 10) {
    const bytes = crypto.getRandomValues(new Uint8Array(n));
    return Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

export async function sha256(text) {
    const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
    return b64url(new Uint8Array(d));
}

async function hmacKey(secret) {
    if(!secret || secret.length < 16) throw new Error('TOKEN_SECRET is missing or too short');
    return crypto.subtle.importKey('raw', enc.encode(secret), {name: 'HMAC', hash: 'SHA-256'}, false, ['sign', 'verify']);
}

export async function sign(payload, secret) {
    const body = b64url(enc.encode(JSON.stringify(payload)));
    const key = await hmacKey(secret);
    const sig = new Uint8Array(await crypto.subtle.sign('HMAC', key, enc.encode(body)));
    return `${body}.${b64url(sig)}`;
}

// the payload, or null for anything forged, garbled or expired
export async function verify(token, secret, now = Date.now()) {
    if(typeof token !== 'string') return null;
    const [body, sig] = token.split('.');
    if(!body || !sig) return null;
    try {
        const key = await hmacKey(secret);
        const ok = await crypto.subtle.verify('HMAC', key, fromB64url(sig), enc.encode(body));
        if(!ok) return null;
        const payload = JSON.parse(new TextDecoder().decode(fromB64url(body)));
        if(!(payload.exp > now)) return null;
        return payload;
    } catch(_) {
        return null;
    }
}

// equal-time string compare, for keys
export function same(a, b) {
    if(typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
    let d = 0;
    for(let i = 0; i < a.length; i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i);
    return d === 0;
}

// A ride's links, kept for its host (GET /api/host/rides): sealed with
// AES-GCM under a key drawn from TOKEN_SECRET, so D1 alone doesn't give them
// away. `<iv>.<ciphertext>`, base64url.
async function sealKey(secret) {
    if(!secret || secret.length < 16) throw new Error('TOKEN_SECRET is missing or too short');
    const raw = await crypto.subtle.digest('SHA-256', enc.encode(`${secret}:ride-keys`));
    return crypto.subtle.importKey('raw', raw, {name: 'AES-GCM'}, false, ['encrypt', 'decrypt']);
}

export async function seal(value, secret) {
    const iv = crypto.getRandomValues(new Uint8Array(12));
    const ct = await crypto.subtle.encrypt({name: 'AES-GCM', iv}, await sealKey(secret), enc.encode(JSON.stringify(value)));
    return `${b64url(iv)}.${b64url(new Uint8Array(ct))}`;
}

// the value, or null for anything that doesn't open
export async function unseal(sealed, secret) {
    if(typeof sealed !== 'string') return null;
    const [iv, ct] = sealed.split('.');
    if(!iv || !ct) return null;
    try {
        const out = await crypto.subtle.decrypt({name: 'AES-GCM', iv: fromB64url(iv)}, await sealKey(secret), fromB64url(ct));
        return JSON.parse(new TextDecoder().decode(out));
    } catch(_) {
        return null;
    }
}

// who hosts, as the Pages side names them: "Name <strava:123>" → strava:123;
// a household email stays itself
export function hostIdOf(host) {
    const m = /<([^<>]+)>\s*$/.exec(String(host ?? ''));
    return m ? m[1] : String(host ?? '').trim() || null;
}
