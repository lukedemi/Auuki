/**
 * @jest-environment jsdom
 */
import { xf } from '../src/functions.js';
import { LiveSources } from '../src/ble/live-sources.js';

describe('the trainer stands in for a device that is not connected', () => {
    const live = LiveSources();
    test('the picked device always counts', () => {
        expect(live.takes('power', 'ble:powerMeter', 'ble:powerMeter')).toBe(true);
    });
    test('pedals picked but not connected: the trainer\'s power and cadence are used', () => {
        expect(live.takes('power', 'ble:controllable', 'ble:powerMeter')).toBe(true);
        expect(live.takes('cadence', 'ble:controllable', 'ble:powerMeter')).toBe(true);
    });
    test('once the pedals connect, the trainer steps aside', () => {
        xf.dispatch('ble:powerMeter:connected');
        expect(live.takes('power', 'ble:controllable', 'ble:powerMeter')).toBe(false);
        xf.dispatch('ble:powerMeter:disconnected');
        expect(live.takes('power', 'ble:controllable', 'ble:powerMeter')).toBe(true);
    });
    test('only the trainer stands in, and only for power, cadence and speed', () => {
        expect(live.takes('power', 'ble:speedCadenceSensor', 'ble:powerMeter')).toBe(false);
        expect(live.takes('heartRate', 'ble:controllable', 'ble:heartRateMonitor')).toBe(false);
    });
});
