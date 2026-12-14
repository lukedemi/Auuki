//
// The workout graph's bar widths, snapped to whole screen pixels.
//
// Each step is its own bar, and a 1-minute step on a 2:25 workout across the
// ride screen is ~6.4 px wide. Left fractional, the browser snaps each bar's
// edges to whole pixels on its own, so four identical overs came out 7, 6, 6
// and 7 px (rider, Dec 14, 2026: "the intervals here look different sizes,
// even though all four are exactly 1 minute"). So every width is rounded
// here, in device pixels, from its own duration alone: equal durations, equal
// widths. What rounding leaves over (a few pixels) goes to the longest bar,
// where it cannot be seen, so the bars still fill the graph exactly.
//
export function barWidths(durations, totalWidth, dpr = 1) {
    const ratio = dpr > 0 ? dpr : 1;
    const total = durations.reduce((a, d) => a + Math.max(0, d || 0), 0);
    const W = Math.floor(totalWidth * ratio);
    if(!(total > 0) || !(W > 0)) return durations.map(() => 0);

    const px = durations.map((d) => Math.max(1, Math.round(Math.max(0, d || 0) * W / total)));
    const diff = W - px.reduce((a, x) => a + x, 0);
    if(diff !== 0) {
        let longest = 0;
        durations.forEach((d, i) => { if((d || 0) > (durations[longest] || 0)) longest = i; });
        px[longest] = Math.max(1, px[longest] + diff);
    }
    return px.map((x) => x / ratio);
}
