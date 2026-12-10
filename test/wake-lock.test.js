/**
 * @jest-environment jsdom
 */
import { WakeLock, wanted, PAUSE_HOLD_MS } from '../src/lock.js';

// Dec 10, 2026: a rider's laptop was flat in the morning, the finished ride
// still on screen. The screen is kept on only while a ride is under way.
describe('wanted', () => {
    test('riding keeps the screen on', () => expect(wanted('started', null, 0)).toBe(true));
    test('before or after a ride it does not', () => {
        expect(wanted('stopped', null, 0)).toBe(false);
        expect(wanted(undefined, null, 0)).toBe(false);
    });
    test('a short pause keeps it on, a long one lets go', () => {
        expect(wanted('paused', 0, PAUSE_HOLD_MS - 1)).toBe(true);
        expect(wanted('paused', 0, PAUSE_HOLD_MS)).toBe(false);
    });
});

describe('WakeLock', () => {
    let now, nav, sentinels;
    const flush = () => new Promise(r => setTimeout(r, 0));
    beforeEach(() => {
        now = 0; sentinels = [];
        nav = {wakeLock: {request: jest.fn(async () => {
            const s = {released: false, release: jest.fn(function() { this.released = true; }), addEventListener: () => {}};
            sentinels.push(s); return s;
        })}};
    });
    const make = () => new WakeLock({nav, doc: {visibilityState: 'visible'}, clock: () => now});

    test('nothing is held when the page opens', async () => {
        const l = make();
        await l.sync();
        expect(nav.wakeLock.request).not.toHaveBeenCalled();
    });
    test('held from start, let go when the ride ends', async () => {
        const l = make();
        l.onStatus('started'); await flush();
        expect(l.isLocked).toBe(true);
        l.onStatus('stopped'); await flush();
        expect(l.isLocked).toBe(false);
        expect(sentinels[0].released).toBe(true);
        clearInterval(l.timer);
    });
    test('a pause walked away from lets the screen sleep', async () => {
        const l = make();
        l.onStatus('started'); await flush();
        l.onStatus('paused');  await flush();
        expect(l.isLocked).toBe(true);
        now = PAUSE_HOLD_MS + 1;
        await l.sync();
        expect(l.isLocked).toBe(false);
        l.onStatus('started'); await flush();
        expect(l.isLocked).toBe(true);
        clearInterval(l.timer);
    });
});
