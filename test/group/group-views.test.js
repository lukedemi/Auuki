/**
 * @jest-environment jsdom
 */
import { lapHeading } from '../../src/views/lap-heading.js';

describe('lap heading', () => {
    test('Lap with no workout, the interval in one', () => {
        expect(lapHeading({workoutStatus: 'stopped', intervalIndex: 0, count: 7})).toBe('Lap');
        expect(lapHeading({workoutStatus: 'started', intervalIndex: 2, count: 7})).toBe('Interval 3 of 7');
        expect(lapHeading({workoutStatus: 'started', intervalIndex: 9, count: 7})).toBe('Interval 7 of 7');
    });
    test('a group ride before and after', () => {
        expect(lapHeading({groupPhase: 'warmup', startsIn: 252})).toBe('Starts in 4:12');
        expect(lapHeading({groupPhase: 'cooldown', workoutStatus: 'done'})).toBe('Cool-down');
        expect(lapHeading({groupPhase: 'workout', workoutStatus: 'started', intervalIndex: 0, count: 3})).toBe('Interval 1 of 3');
    });
});
