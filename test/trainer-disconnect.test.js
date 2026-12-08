/**
 * @jest-environment jsdom
 */
import { xf } from '../src/functions.js';
import '../src/views/connection-switch.js';
import '../src/views/pause-overlay.js';

// Dec 8, 2026, the rider's dad: a tap on Trainer mid-ride disconnected the
// KICKR, and the paused screen then never said why it kept pausing.
describe('a connected trainer takes two taps to disconnect', () => {
    let el, sent, abort;
    beforeEach(() => {
        jest.useFakeTimers();
        document.body.innerHTML = `<connection-switch for="ble:controllable" id="switch-controllable">
            <div class="connection-switch--indicator off"></div><div class="connection-switch--label">Trainer</div></connection-switch>`;
        el = document.querySelector('connection-switch');
        sent = 0;
        abort = new AbortController();
        xf.sub('ui:ble:controllable:switch', () => sent++, {signal: abort.signal});
    });
    afterEach(() => { abort.abort(); jest.useRealTimers(); });
    const tap = () => el.dispatchEvent(new Event('pointerup'));

    test('off: one tap connects', () => {
        tap();
        expect(sent).toBe(1);
    });
    test('on: the first tap only asks, the second disconnects', () => {
        xf.dispatch('ble:controllable:connected');
        tap();
        expect(sent).toBe(0);
        expect(el.textContent).toContain('Tap again to disconnect');
        tap();
        expect(sent).toBe(1);
        expect(el.textContent).toContain('Trainer');
    });
    test('on: the ask lapses after 3 s', () => {
        xf.dispatch('ble:controllable:connected');
        tap();
        jest.advanceTimersByTime(3100);
        expect(el.textContent).toContain('Trainer');
        tap();
        expect(sent).toBe(0);
    });
});

describe('the paused screen says when there is no trainer', () => {
    let po, sent, abort;
    beforeEach(() => {
        po = document.createElement('pause-overlay');
        document.body.append(po);
        sent = 0;
        abort = new AbortController();
        xf.sub('ui:ble:controllable:switch', () => sent++, {signal: abort.signal});
    });
    afterEach(() => { po.remove(); abort.abort(); });

    test('no trainer or power meter: the reason and a Connect trainer button', () => {
        expect(po.classList.contains('no-trainer')).toBe(true);
        expect(po.querySelector('.po--why').textContent).toContain("trainer isn't connected");
        po.querySelector('.po--connect').click();
        expect(sent).toBe(1);
    });
    test('a trainer connected: neither', () => {
        xf.dispatch('ble:controllable:connected');
        expect(po.classList.contains('no-trainer')).toBe(false);
        xf.dispatch('ble:controllable:disconnected');
        expect(po.classList.contains('no-trainer')).toBe(true);
    });
});
