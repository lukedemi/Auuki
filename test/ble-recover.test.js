/**
 * @jest-environment jsdom
 */
import Connectable from '../src/ble/connectable.js';

// Dec 14, 2026: twice on one ride the heart-rate strap dropped when the rider
// walked out of the room during a pause, and the app looked for it for 60 s
// and then never again. A dropped device is looked for until it is back.
function FakeDevice() {
    const listeners = {};
    const server = { getPrimaryServices: async () => [] };
    const dev = {
        id: 'hr1', name: '8544-1',
        addEventListener(type, fn, opts) {
            (listeners[type] ??= []).push(fn);
            opts?.signal?.addEventListener('abort', () => { listeners[type] = listeners[type].filter((f) => f !== fn); });
        },
        watchAdvertisements: jest.fn(async () => {}),
        gatt: { connect: jest.fn(async () => server), disconnect: jest.fn() },
        fire(type) { (listeners[type] ?? []).slice().forEach((f) => f({device: dev})); },
        count(type) { return (listeners[type] ?? []).length; },
    };
    return dev;
}

describe('a dropped device is looked for until it is back', () => {
    let dev, calls, c;
    beforeEach(async () => {
        jest.useFakeTimers();
        dev = FakeDevice();
        Object.defineProperty(navigator, 'bluetooth', {value: {getDevices: async () => [dev]}, configurable: true});
        calls = {connected: 0, fail: 0, disconnect: 0, recover: []};
        c = Connectable({
            device: dev,
            setup: async () => true,
            onConnected: () => calls.connected++,
            onConnectFail: () => calls.fail++,
            onDisconnect: () => calls.disconnect++,
            onRecover: (r) => calls.recover.push(r),
        });
        await c.connect();
        expect(c.isConnected()).toBe(true);
    });
    afterEach(() => { jest.useRealTimers(); });

    test('gone five minutes, back on its own', async () => {
        dev.fire('gattserverdisconnected');
        expect(c.isConnected()).toBe(false);
        expect(calls.disconnect).toBe(1);
        // five minutes out of the room: each watch times out at 60 s
        await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
        expect(calls.recover.length).toBeGreaterThanOrEqual(4);
        expect(calls.recover.every((r) => !r.ok)).toBe(true);
        expect(calls.fail).toBe(0);          // the switch keeps saying connecting
        // back in the room: it advertises, and it is connected again
        dev.fire('advertisementreceived');
        await jest.advanceTimersByTimeAsync(10);
        expect(c.isConnected()).toBe(true);
        expect(calls.connected).toBe(2);
        expect(calls.recover.at(-1).ok).toBe(true);
        // one disconnect listener, so the next drop is one drop
        expect(dev.count('gattserverdisconnected')).toBe(1);
        dev.fire('gattserverdisconnected');
        expect(calls.disconnect).toBe(2);
    });

    test('a tap on the switch stops the looking', async () => {
        dev.fire('gattserverdisconnected');
        await jest.advanceTimersByTimeAsync(30 * 1000);
        expect(c.cancelWatch()).toBe(true);
        const before = dev.watchAdvertisements.mock.calls.length;
        await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
        expect(dev.watchAdvertisements.mock.calls.length).toBe(before);
        expect(c.isConnected()).toBe(false);
    });

    test('a disconnect the rider asked for is not a dropout', async () => {
        await c.disconnect();
        await jest.advanceTimersByTimeAsync(5 * 60 * 1000);
        expect(calls.recover.length).toBe(0);
        expect(dev.watchAdvertisements).not.toHaveBeenCalled();
    });

    test('without watchAdvertisements it tries the connection, backing off to 30 s', async () => {
        delete dev.watchAdvertisements;
        dev.gatt.connect.mockImplementation(async () => { throw new Error('out of range'); });
        dev.fire('gattserverdisconnected');
        await jest.advanceTimersByTimeAsync(10 * 60 * 1000);
        const n = dev.gatt.connect.mock.calls.length;
        // 3, 6, … 30 s apart: about 25 tries in ten minutes, not hundreds
        expect(n).toBeGreaterThan(15);
        expect(n).toBeLessThan(40);
        expect(calls.recover.at(-1).reason).toBe('out of range');
    });
});
