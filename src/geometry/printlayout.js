// From the drawer to the print beds. The layout editor shows the drawer assembled: the bins sit in the baseplate's
// sockets, raised to its height. To print, every part goes flat on a bed instead, side by side in rows, and when a
// bed is full, onto the next one. Every part is already modelled the way it prints (base down, open side up), so
// nothing is turned: only placed.

/**
 * The part of a bed that parts may use: the bed, less the areas the printer keeps clear (its purge and wiper corners: the slicer
 * says "too close to the exclusion area" otherwise). `exclusions` are rectangles [x0, y0, x1, y1] from the bed's front-left
 * corner. An area at the bed's edge costs a strip off that side, `margin` wider than the area; a corner costs the cheaper of its
 * two sides. Returns { x0, y0, width, depth }: where the usable part starts, and its size.
 */
export function usableBed({ bedWidth = 256, bedDepth = 256, exclusions = [] } = {}, margin = 3) {
    let x0 = 0, y0 = 0, x1 = bedWidth, y1 = bedDepth;
    for (const [ex0, ey0, ex1, ey1] of exclusions ?? []) {
        const cuts = [];
        if (ex1 >= bedWidth - 1e-6) cuts.push({ loss: bedWidth - ex0 + margin, apply: () => { x1 = Math.min(x1, ex0 - margin); } });
        if (ex0 <= 1e-6) cuts.push({ loss: ex1 + margin, apply: () => { x0 = Math.max(x0, ex1 + margin); } });
        if (ey1 >= bedDepth - 1e-6) cuts.push({ loss: bedDepth - ey0 + margin, apply: () => { y1 = Math.min(y1, ey0 - margin); } });
        if (ey0 <= 1e-6) cuts.push({ loss: ey1 + margin, apply: () => { y0 = Math.max(y0, ey1 + margin); } });
        cuts.sort((a, b) => a.loss - b.loss)[0]?.apply();
    }
    return { x0, y0, width: Math.max(0, x1 - x0), depth: Math.max(0, y1 - y0) };
}

/**
 * Pack items ({ w, d }) on print beds: biggest first, each at the lowest, leftmost free place on the first bed that has one, else on a
 * new bed. A bed's free space starts as the bed, less the areas the printer keeps clear (`exclusions`, with `margin` around them),
 * so a part may stand right beside such an area, and anywhere clear of it (not only in the strip beside it). The gap between parts is
 * kept by packing each part grown by `gap` to the right and the top, in a bed grown by the same. This is MaxRects: a list of the
 * biggest free rectangles, each cut up as a part is placed.
 * Each bed's parts are then moved, together, to the middle of the bed (see centreShift()).
 * Returns { beds: [{ oversize }], placed: [[item, [bed, x, y]]] } in the items' order. A part that fits no bed, even an empty one,
 * gets a bed of its own, flagged oversize, at (0, 0).
 */
export function packOnBeds(items, { bedWidth = 256, bedDepth = 256, gap = 4, exclusions = [], margin = 3 } = {}) {
    const EPS = 1e-6;
    const inside = (a, b) => b.x <= a.x + EPS && b.y <= a.y + EPS && b.x + b.w >= a.x + a.w - EPS && b.y + b.h >= a.y + a.h - EPS; // a inside b
    const cut = (free, r) => {
        const out = [];
        for (const f of free) {
            if (r.x >= f.x + f.w - EPS || r.x + r.w <= f.x + EPS || r.y >= f.y + f.h - EPS || r.y + r.h <= f.y + EPS) { out.push(f); continue; }
            if (r.x > f.x + EPS) out.push({ x: f.x, y: f.y, w: r.x - f.x, h: f.h });
            if (r.x + r.w < f.x + f.w - EPS) out.push({ x: r.x + r.w, y: f.y, w: f.x + f.w - (r.x + r.w), h: f.h });
            if (r.y > f.y + EPS) out.push({ x: f.x, y: f.y, w: f.w, h: r.y - f.y });
            if (r.y + r.h < f.y + f.h - EPS) out.push({ x: f.x, y: r.y + r.h, w: f.w, h: f.y + f.h - (r.y + r.h) });
        }
        return out.filter((a, i) => !out.some((b, j) => j !== i && inside(a, b) && (!inside(b, a) || j < i)));
    };
    // A part grown by the gap may not touch an area's margin: the area, grown by the margin, less the gap on its near sides
    const fresh = () => exclusions.reduce((free, [x0, y0, x1, y1]) => cut(free, { x: x0 - margin + gap, y: y0 - margin + gap, w: x1 + margin - (x0 - margin + gap), h: y1 + margin - (y0 - margin + gap) }), [{ x: 0, y: 0, w: bedWidth + gap, h: bedDepth + gap }]);
    const spot = (free, w, h) => {
        let best = null;
        for (const f of free) if (f.w >= w - EPS && f.h >= h - EPS && (!best || f.y < best.y - EPS || (Math.abs(f.y - best.y) < EPS && f.x < best.x))) best = f;
        return best;
    };
    const beds = []; // { free, oversize }
    // Parts that fit no bed, even an empty one, come last, each on a bed of its own (flagged), so that they poke out over nothing
    const empty = fresh();
    const fits = (item) => Boolean(spot(empty, item.w + gap, item.d + gap));
    const results = new Map();
    for (const item of items.filter(fits)) {
        const w = item.w + gap, h = item.d + gap;
        let found = null;
        for (let b = 0; b < beds.length && !found; b++) {
            const at = spot(beds[b].free, w, h);
            if (at) { beds[b].free = cut(beds[b].free, { x: at.x, y: at.y, w, h }); found = [b, at.x, at.y]; }
        }
        if (!found) {
            const bed = { free: fresh(), oversize: false };
            const at = spot(bed.free, w, h);
            bed.free = cut(bed.free, { x: at.x, y: at.y, w, h });
            beds.push(bed);
            found = [beds.length - 1, at.x, at.y];
        }
        results.set(item, found);
    }
    for (const item of items.filter((i) => !fits(i))) {
        beds.push({ free: [], oversize: true });
        results.set(item, [beds.length - 1, 0, 0]);
    }
    // The packing starts at the bed's front-left corner and leaves what is left over at the back and the right. A bed's parts are better
    // in the middle of the plate (printers heat, level and wipe best there): move each bed's parts, as one block, to its centre, as far
    // as the areas the printer keeps clear allow
    for (let b = 0; b < beds.length; b++) {
        if (beds[b].oversize) continue;
        const spots = items.filter((item) => results.get(item)[0] === b).map((item) => ({ w: item.w, d: item.d, at: results.get(item) }));
        const [dx, dy] = centreShift(spots, { bedWidth, bedDepth, exclusions, margin });
        for (const s of spots) { s.at[1] += dx; s.at[2] += dy; }
    }
    const placed = items.map((item) => [item, results.get(item)]);
    return { beds: beds.map(({ oversize }) => ({ oversize })), placed };
}

/**
 * How far to move a bed's parts (spots: { w, d, at: [bed, x, y] }), all by the same amount, to put the block they make in the middle
 * of the bed, without touching an area the printer keeps clear (grown by `margin`). If the middle is not free, the nearest to it that
 * is: along the way to the middle, or on one axis only, as far as it goes. Returns [dx, dy].
 */
export function centreShift(spots, { bedWidth = 256, bedDepth = 256, exclusions = [], margin = 3 } = {}) {
    if (!spots.length) return [0, 0];
    const x0 = Math.min(...spots.map((s) => s.at[1])), x1 = Math.max(...spots.map((s) => s.at[1] + s.w));
    const y0 = Math.min(...spots.map((s) => s.at[2])), y1 = Math.max(...spots.map((s) => s.at[2] + s.d));
    const want = [(bedWidth - (x1 - x0)) / 2 - x0, (bedDepth - (y1 - y0)) / 2 - y0];
    const free = ([dx, dy]) => spots.every((s) => exclusions.every(([a0, b0, a1, b1]) => {
        const x = s.at[1] + dx, y = s.at[2] + dy;
        return x >= a1 + margin - 1e-6 || x + s.w <= a0 - margin + 1e-6 || y >= b1 + margin - 1e-6 || y + s.d <= b0 - margin + 1e-6;
    }));
    let best = [0, 0];
    for (const dir of [want, [want[0], 0], [0, want[1]]]) {
        for (let t = 1; t > 0; t -= 0.02) {
            const move = [dir[0] * t, dir[1] * t];
            if (free(move)) {
                if (Math.hypot(...move) > Math.hypot(...best)) best = move;
                break;
            }
        }
    }
    return best;
}

/**
 * Lay parts out on print beds: every instance of every part, on z = 0. The packing is "shelves": the parts, deepest
 * first, go left to right in rows (shelves) from the bed's front-left corner (x right, y to the back); a part goes
 * on the first shelf of the first bed with room for it, else on a new shelf, else on a new bed. A part bigger than
 * the bed gets a bed of its own, marked `oversize`.
 *
 * In the 3D view the beds stand in a grid, `bedGap` apart. Returns { parts, beds }: the parts with the
 * same meshes, keys and ids (so the viewer reuses their geometry and selection still works), new instances and, for
 * each instance, the index of its bed (`part.beds`); and the beds as { x, y, width, depth, oversize }.
 */
export function printLayout(parts, { bedWidth = 256, bedDepth = 256, gap = 4, bedGap = 40, exclusions = [] } = {}) {
    // Every instance is an item to place
    const items = [];
    parts.forEach((part, p) => {
        const { min, max } = part.mesh.bounds;
        const [w, d] = [max[0] - min[0], max[1] - min[1]];
        for (let i = 0; i < part.instances.length; i++) items.push({ p, i, w, d, order: items.length });
    });
    // Biggest first (then deepest, then in the parts' order), as the packer wants them
    items.sort((a, b) => b.w * b.d - a.w * a.d || b.d - a.d || a.order - b.order);

    const { beds, placed } = packOnBeds(items, { bedWidth, bedDepth, gap, exclusions });

    // In the 3D view, the beds in a grid, numbered in reading order: bed 1 at the back left, as seen from the front
    const cols = Math.ceil(Math.sqrt(beds.length));
    const rows = Math.ceil(beds.length / cols);
    const origin = (b) => [(b % cols) * (bedWidth + bedGap), (rows - 1 - Math.floor(b / cols)) * (bedDepth + bedGap)];

    const out = parts.map((part) => ({ ...part, instances: new Array(part.instances.length), beds: new Array(part.instances.length) }));
    for (const [item, [b, x, y]] of placed) {
        const { min } = parts[item.p].mesh.bounds;
        const [bx, by] = origin(b);
        // Where the mesh's origin goes, so that its bounding box starts at (x, y, 0) on bed b
        out[item.p].instances[item.i] = [bx + x - min[0], by + y - min[1], -min[2]];
        out[item.p].beds[item.i] = b;
    }
    return {
        parts: out,
        beds: beds.map((bed, b) => {
            const [x, y] = origin(b);
            return { x, y, width: bedWidth, depth: bedDepth, oversize: bed.oversize, exclusions };
        }),
    };
}

/**
 * One scene per bed, for the downloads: each bed's parts, with only their instances on that bed, in the bed's own
 * coordinates (from its front-left corner, as slicers place a 3MF's parts).
 */
export function bedScenes({ parts, beds }) {
    return beds.map((bed, b) => ({
        bed,
        parts: parts
            .map((part) => ({
                ...part,
                instances: part.instances.filter((_, i) => part.beds[i] === b).map(([x, y, z]) => [x - bed.x, y - bed.y, z]),
            }))
            .filter((part) => part.instances.length > 0),
    }));
}

/**
 * The parts of a layout with their instances in each bed's own coordinates (from its front-left corner), keeping which bed
 * each is on (`beds`): what a 3MF with plates needs (see to3MFPlates()).
 */
export function plateParts({ parts, beds }) {
    return parts.map((part) => ({
        ...part,
        instances: part.instances.map(([x, y, z], i) => [x - beds[part.beds[i]].x, y - beds[part.beds[i]].y, z]),
    }));
}
