//
// The group ride's tiles: the shape of a camera's picture, as big as the
// space allows (views/group-views.js).
//

export const CAMERA = 16 / 9;    // a webcam's picture
const GAP = 8;

// n tiles of the camera's shape in a box: the column count that makes them
// biggest, and their size in px
export function tileLayout(box, n, aspect = CAMERA, gap = GAP) {
    let best = {cols: 1, w: 0, h: 0};
    for(let cols = 1; cols <= Math.max(1, n); cols++) {
        const rows = Math.ceil(Math.max(1, n) / cols);
        const w = Math.floor(Math.min((box.width - gap * (cols - 1)) / cols, ((box.height - gap * (rows - 1)) / rows) * aspect));
        if(w > best.w) best = {cols, w, h: Math.floor(w / aspect)};
    }
    return best;
}
