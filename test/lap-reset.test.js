/**
 * @jest-environment jsdom
 */
import { xf } from '../src/functions.js';
import { models } from '../src/models/models.js';

// Dec 21, 2026: "hit the lap button, and it's not changing the power lap
// power at all. It just started a timer"
describe('the lap button restarts the lap averages', () => {
    test('Power Lap and HR Lap count from the press', () => {
        [300, 300, 300].forEach((w) => models.powerLap.setState(w));
        [150, 150].forEach((h) => models.heartRateLap.setState(h));
        expect(models.powerLap.state).toBe(300);
        xf.dispatch('stopwatch:lap', {n: 1, last: null});
        expect(models.powerLap.setState(200)).toBe(200);
        expect(models.powerLap.setState(210)).toBe(205);
        expect(models.heartRateLap.setState(120)).toBe(120);
    });
});
