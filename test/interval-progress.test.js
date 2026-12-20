/**
 * @jest-environment jsdom
 */
import { intervalProgress } from '../src/views/data-views.js';

describe('how far into the interval', () => {
    test('into it, of how long', () => {
        expect(intervalProgress({duration: 900, left: 770})).toBe('2:10 in · of 15:00');
    });
    test('grown by +1 / +5 min: what it was planned at', () => {
        expect(intervalProgress({duration: 15 + 480, left: 470, added: 480})).toBe('0:25 in · of 8:15 · planned 0:15');
    });
    test('nothing to say without a duration', () => {
        expect(intervalProgress({duration: 0, left: 5})).toBe('');
        expect(intervalProgress({duration: 60, left: NaN})).toBe('');
    });
});
