import { xf } from './functions.js';

//
// The screen wake lock: held only while a ride is under way (Dec 10, 2026, a
// rider's laptop was flat in the morning, the finished ride still on screen:
// the page used to hold the lock from load until the tab closed, so a laptop
// left open on infERGno could never sleep).
//
// Held while the timer runs, and for a while into a pause (a drink, a phone
// call); a pause longer than PAUSE_HOLD_MS is a ride walked away from, and the
// screen may sleep as any other page's would. Not held before a ride starts or
// after it ends.
//
export const PAUSE_HOLD_MS = 15 * 60 * 1000;

// whether the screen should be kept on, from the timer's state
export function wanted(status, pausedAt, now) {
    if(status === 'started') return true;
    if(status === 'paused') return pausedAt == null || now - pausedAt < PAUSE_HOLD_MS;
    return false;
}

class WakeLock {
    constructor({nav = globalThis.navigator, doc = globalThis.document, clock = () => Date.now()} = {}) {
        this.nav = nav;
        this.doc = doc;
        this.clock = clock;
        this.sentinel = null;
        this.pending = false;
        this.status = 'stopped';
        this.pausedAt = null;
        this.timer = null;
        this.isLocable = !!nav && ('wakeLock' in nav);
    }
    get isLocked() { return !!this.sentinel; }
    init() {
        // the session backup on leaving, wake lock or not (db.js)
        window.addEventListener('beforeunload', () => xf.dispatch('lock:beforeunload'));
        if(!this.isLocable) return this;
        xf.sub('db:watchStatus', (s) => this.onStatus(s));
        this.doc?.addEventListener?.('visibilitychange', () => this.sync());
        return this;
    }
    onStatus(status) {
        if(status === 'paused' && this.status !== 'paused') this.pausedAt = this.clock();
        if(status !== 'paused') this.pausedAt = null;
        this.status = status;
        // while paused, look again each minute, so a long pause lets go
        clearInterval(this.timer);
        this.timer = status === 'paused' ? setInterval(() => this.sync(), 60 * 1000) : null;
        this.sync();
    }
    visible() { return (this.doc?.visibilityState ?? 'visible') === 'visible'; }
    async sync() {
        const want = wanted(this.status, this.pausedAt, this.clock());
        if(want && !this.sentinel && !this.pending && this.visible()) {
            this.pending = true;
            try {
                const s = await this.nav.wakeLock.request('screen');
                this.sentinel = s;
                s.addEventListener?.('release', () => {
                    if(this.sentinel === s) this.sentinel = null;
                    xf.dispatch('lock:release');
                });
                // the ride may have ended while the request was out
                if(!wanted(this.status, this.pausedAt, this.clock())) this.release();
            } catch(e) {
                console.warn(`wake-lock: not-supported:`, e);
            } finally {
                this.pending = false;
            }
        } else if(!want && this.sentinel) {
            this.release();
        }
    }
    release() {
        const s = this.sentinel;
        this.sentinel = null;
        try { s?.release?.(); } catch(e) {}
    }
}

const lock = typeof window === 'undefined' ? null : new WakeLock().init();

export { lock, WakeLock };
