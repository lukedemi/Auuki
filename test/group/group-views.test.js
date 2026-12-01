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

import { tileLayout } from '../../src/group/layout.js';

describe('tile layout', () => {
    const shape = ({w, h}) => w / h;
    test('every tile is the camera\'s shape', () => {
        for(const n of [1, 2, 3, 5, 8, 10]) {
            const t = tileLayout({width: 1390, height: 810}, n);
            expect(shape(t)).toBeCloseTo(16 / 9, 1);
        }
    });
    test('the column count that makes them biggest, and they fit', () => {
        const box = {width: 1390, height: 810};
        expect(tileLayout(box, 1)).toMatchObject({cols: 1});
        expect(tileLayout(box, 4)).toMatchObject({cols: 2});
        const five = tileLayout(box, 5);
        const rows = Math.ceil(5 / five.cols);
        expect(five.cols * five.w + (five.cols - 1) * 8).toBeLessThanOrEqual(box.width);
        expect(rows * five.h + (rows - 1) * 8).toBeLessThanOrEqual(box.height);
    });
});
