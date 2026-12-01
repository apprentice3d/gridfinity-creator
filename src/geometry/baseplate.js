// The baseplate generator. A baseplate is a slab with one socket per grid cell: the socket is the negative of a bin's
// foot (a 45° chamfer, a vertical band, a small chamfer), so bins drop in and stay put.
//
//   1. plan:       planning.js decides the grid, the padding and the pieces that fit on the printer
//   2. the plate:  the whole plate in one solid: a rounded slab, minus the sockets, minus the options' holes
//   3. the pieces: each piece is the plate intersected with its "jigsaw region": the piece's rectangle, plus the
//                  dovetail tabs it gives its neighbours, minus the tabs it receives, shrunk by half the clearance.
//                  Building the plate first, then cutting it, means the joints follow the sockets' profile for free.
//
// Coordinates: the grid is centred on (0, 0). Each piece's mesh is centred on its own cells (`piece.centre`).

import { SPEC, cellCentres } from './spec.js';
import { build, keep, kernel, toMesh } from './kernel.js';
import { planBaseplate } from './planning.js';
import { cylinder, roundedBox, roundedRectPoints, stackedHull, unionAll } from './shapes.js';
import { hexagons } from './honeycomb.js';

export const BASEPLATE_DEFAULTS = Object.freeze({
    sizeMode: 'cells',      // 'cells' | 'drawer'
    cellsX: 4,
    cellsY: 3,
    drawerWidth: 300,       // mm, inside of the drawer
    drawerDepth: 200,
    fitClearance: 1,        // mm of play, in total, on each axis
    alignX: 'center',       // where the grid sits in the drawer: 'start' | 'center' | 'end'
    alignY: 'center',
    bottom: 'open',         // 'open': just the frame (lightest) | 'flat': a floor under the sockets
    bottomThickness: 3,     // mm, for a flat bottom
    magnets: false,         // magnet pockets in the floor, under the bins' magnets
    screws: false,          // a countersunk screw hole in the middle of every cell, to fix the plate in a drawer
    lightweight: false,     // cut the middle of every cell out of the floor
    honeycomb: false,       // ...or hexagonal holes all over it (see honeycombFloor): lighter still, and quicker to print
    honeyCell: 9,           // mm, a hole across its flats
    honeyRib: 2,            // mm, the material between two holes
    honeyBorder: 3,         // mm, left solid along the plate's edge
    split: true,            // cut the plate into pieces that fit on the printer
    maxPrintX: 256,         // the print bed: 256 x 256 mm is an Elegoo Centauri Carbon 2
    maxPrintY: 256,
    connectors: 'dovetail', // how split pieces join: 'dovetail' | 'none'
    jointClearance: 0.2,    // mm of play in the dovetail joints, in total
});

// The dovetail tab, as in the classic jigsaw baseplates: narrow at the seam, wider at its tip, so it locks
export const DOVETAIL = Object.freeze({ neck: 2.2, head: 3.6, depth: 2 });

/** The height of a baseplate: the socket, plus the floor if there is one. */
export function baseplateHeight(params) {
    return floorThickness({ ...BASEPLATE_DEFAULTS, ...params }) + SPEC.socket.height;
}

function floorThickness(p) {
    const needsFloor = p.bottom === 'flat' || p.magnets || p.screws;
    if (!needsFloor) return 0;
    // Magnets need their pocket plus 0.4 mm under it
    return Math.max(p.bottomThickness, p.magnets ? SPEC.magnet.depth + 0.4 : 0, p.screws ? 2 : 0);
}

/** The plan, with the print size reduced by what the dovetail tabs stick out. */
export function baseplatePlan(params) {
    const p = { ...BASEPLATE_DEFAULTS, ...params };
    const margin = p.split && p.connectors === 'dovetail' ? DOVETAIL.depth + 0.5 : 0;
    return planBaseplate({ ...p, maxPrintX: p.maxPrintX - margin, maxPrintY: p.maxPrintY - margin });
}

/** Plan and build every piece of a baseplate. Returns { plan, pieces: [{ piece, mesh }], height }. */
export function buildBaseplate(params) {
    const p = { ...BASEPLATE_DEFAULTS, ...params };
    const plan = baseplatePlan(p);
    const pieces = build(() => {
        const plate = wholePlate(plan, p);
        if (plan.pieces.length === 1) return [{ piece: plan.pieces[0], mesh: toMesh(plate) }];
        const height = baseplateHeight(p) + 2;
        return plan.pieces.map((piece) => {
            const region = jigsawRegion(plan, piece, p).extrude(height).translate([0, 0, -1]);
            const solid = plate.intersect(region).translate([-piece.centre[0], -piece.centre[1], 0]);
            return { piece, mesh: toMesh(solid) };
        });
    });
    return { plan, pieces, height: baseplateHeight(p) };
}

/** The whole plate, in world coordinates, as a Manifold solid. Call it inside build(). */
export function wholePlate(plan, p) {
    const floor = floorThickness(p);
    const top = floor + SPEC.socket.height;
    const { left, right, front, back } = plan.padding;
    const gridW = plan.cellsX * SPEC.pitch;
    const gridD = plan.cellsY * SPEC.pitch;
    const xs = cellCentres(plan.cellsX);
    const ys = cellCentres(plan.cellsY);

    // The slab: the cells plus the padding, shifted when the padding isn't the same on both sides
    let solid = roundedBox(gridW + left + right, gridD + front + back, SPEC.socket.cornerRadius, 0, top,
        (right - left) / 2, (back - front) / 2);

    // The sockets. [inset, z] from the top down; at the top, a socket is the full 42 x 42 mm cell, so neighbouring
    // sockets meet in a sharp ridge. With no floor, the socket goes through the plate.
    const { topChamfer, vertical, bottomChamfer, cornerRadius } = SPEC.socket;
    const sections = [
        [-0.01, top + 0.01],
        [topChamfer, top - topChamfer],
        [topChamfer, top - topChamfer - vertical],
        [topChamfer + bottomChamfer, floor],
    ];
    if (floor === 0) sections.push([topChamfer + bottomChamfer, -1]);
    const sockets = [];
    for (const cx of xs) for (const cy of ys) {
        sockets.push(stackedHull({ width: SPEC.pitch, depth: SPEC.pitch, radius: cornerRadius, cx, cy }, sections));
    }
    solid = solid.subtract(unionAll(sockets));

    // Options in the floor
    const cuts = [];
    const o = SPEC.holeOffset;
    for (const cx of xs) for (const cy of ys) {
        if (p.magnets) {
            for (const [dx, dy] of [[o, o], [-o, o], [-o, -o], [o, -o]]) {
                cuts.push(cylinder(SPEC.magnet.diameter, cx + dx, cy + dy, floor - SPEC.magnet.depth, floor + 0.01));
            }
        }
        if (p.screws) {
            cuts.push(cylinder(3.5, cx, cy, -0.01, floor + 0.01, 16));
            cuts.push(countersink(cx, cy, floor));
        } else if (p.lightweight && !p.honeycomb && floor > 0) {
            cuts.push(roundedBox(14, 14, 3, -0.01, floor + 0.01, cx, cy));
        }
    }
    if (p.honeycomb && floor > 0) cuts.push(...honeycombFloor(plan, p, floor, xs, ys));
    if (cuts.length) solid = solid.subtract(unionAll(cuts));
    return solid;
}

/**
 * Hexagonal holes through the floor, as solids to subtract: one honeycomb over the whole plate, `honeyBorder` in from
 * its edge. A hole that would touch a magnet pocket, a screw hole, or a seam where the plate is cut into pieces (with
 * the room its dovetail tabs need) is left out, so those stay whole.
 */
function honeycombFloor(plan, p, floor, xs, ys) {
    const { CrossSection } = kernel();
    const { left, right, front, back } = plan.padding;
    const width = plan.cellsX * SPEC.pitch + left + right, depth = plan.cellsY * SPEC.pitch + front + back;
    const cx = (right - left) / 2, cy = (back - front) / 2, b = p.honeyBorder;
    const rings = hexagons({ u0: cx - width / 2 + b, v0: cy - depth / 2 + b, u1: cx + width / 2 - b, v1: cy + depth / 2 - b, cell: p.honeyCell, rib: p.honeyRib });
    if (!rings.length) return [];
    const disc = (x, y, d) => keep(new CrossSection([roundedRectPoints(d, d, d / 2, x, y, 10)]));
    const guards = [];
    const o = SPEC.holeOffset;
    for (const x of xs) for (const y of ys) {
        if (p.magnets) for (const [dx, dy] of [[o, o], [-o, o], [-o, -o], [o, -o]]) guards.push(disc(x + dx, y + dy, SPEC.magnet.diameter + 3));
        if (p.screws) guards.push(disc(x, y, 7 + 3));
    }
    // The seams between pieces: a strip along each, wide enough for the dovetail tabs
    const strip = p.split && p.connectors === 'dovetail' ? DOVETAIL.depth + 2.5 : 1.5;
    const gridW = plan.cellsX * SPEC.pitch, gridD = plan.cellsY * SPEC.pitch;
    for (const piece of plan.pieces) {
        if (piece.col > 0) { const x = piece.col * SPEC.pitch - gridW / 2; guards.push(keep(new CrossSection([[[x - strip, -1000], [x + strip, -1000], [x + strip, 1000], [x - strip, 1000]]]))); }
        if (piece.row > 0) { const y = piece.row * SPEC.pitch - gridD / 2; guards.push(keep(new CrossSection([[[-1000, y - strip], [1000, y - strip], [1000, y + strip], [-1000, y + strip]]]))); }
    }
    const guard = guards.length ? CrossSection.union(guards) : null;
    const kept = rings.filter((ring) => !guard || keep(new CrossSection([ring])).intersect(guard).area() <= 1e-6);
    return kept.length ? [keep(new CrossSection(kept, 'Positive')).extrude(floor + 0.02).translate([0, 0, -0.01])] : [];
}

// A 90° countersink for a flat-head screw, from 7 mm wide at the floor's top down to the 3.5 mm hole
function countersink(x, y, floor) {
    const { Manifold } = kernel();
    const depth = (7 - 3.5) / 2;
    return Manifold.cylinder(depth + 0.01, 3.5 / 2, 7 / 2 + 0.01, 24).translate([x, y, floor - depth]);
}

/**
 * The 2D region of one piece, as a CrossSection. Convention: across a vertical seam, the left piece gives the tabs;
 * across a horizontal seam, the front piece gives them. Tabs sit on the grid lines that cross the seam, where a cell
 * wall meets it: that's where the plate has material around the joint.
 */
export function jigsawRegion(plan, piece, p) {
    const { CrossSection } = kernel();
    const far = 1000; // outer edges reach far out: the plate's own outline trims them
    const x0 = piece.col * SPEC.pitch - (plan.cellsX * SPEC.pitch) / 2;
    const y0 = piece.row * SPEC.pitch - (plan.cellsY * SPEC.pitch) / 2;
    const x1 = x0 + piece.cellsX * SPEC.pitch;
    const y1 = y0 + piece.cellsY * SPEC.pitch;
    const first = { x: piece.col === 0, y: piece.row === 0 };
    const last = { x: piece.col + piece.cellsX === plan.cellsX, y: piece.row + piece.cellsY === plan.cellsY };

    const rect = [[first.x ? -far : x0, first.y ? -far : y0], [last.x ? far : x1, first.y ? -far : y0],
        [last.x ? far : x1, last.y ? far : y1], [first.x ? -far : x0, last.y ? far : y1]];
    let region = keep(new CrossSection([rect]));

    if (p.connectors === 'dovetail') {
        const hasFloor = floorThickness(p) > 0;
        const along = (start, cells) => tabPositions(start, cells, hasFloor);
        const give = [], take = [];
        if (!last.x) for (const y of along(y0, piece.cellsY)) give.push(tab(x1, y, 'x'));   // right seam: tabs out
        if (!last.y) for (const x of along(x0, piece.cellsX)) give.push(tab(y1, x, 'y'));   // back seam: tabs out
        if (!first.x) for (const y of along(y0, piece.cellsY)) take.push(tab(x0, y, 'x'));  // left seam: sockets
        if (!first.y) for (const x of along(x0, piece.cellsX)) take.push(tab(y0, x, 'y'));  // front seam: sockets
        if (give.length) region = region.add(CrossSection.union(give.map((t) => keep(new CrossSection([t])))));
        if (take.length) region = region.subtract(CrossSection.union(take.map((t) => keep(new CrossSection([t])))));
    }
    // Half the clearance on each side of every seam: two pieces together leave the full clearance
    return p.jointClearance > 0 ? region.offset(-p.jointClearance / 2, 'Miter') : region;
}

// The grid lines inside a seam of `cells` cells starting at `start`. A 1-cell seam has none: with a floor, the joint
// can go in the middle (the floor is solid there); with an open bottom, the middle is a hole, so there's no joint.
function tabPositions(start, cells, hasFloor) {
    const positions = Array.from({ length: cells - 1 }, (_, k) => start + (k + 1) * SPEC.pitch);
    if (positions.length === 0 && hasFloor) positions.push(start + SPEC.pitch / 2);
    return positions;
}

// A dovetail tab sticking out of a seam at `s` (an x for a vertical seam, a y for a horizontal one), centred on `c`
function tab(s, c, axis) {
    const { neck, head, depth } = DOVETAIL;
    const local = [[-0.5, -neck / 2], [0, -neck / 2], [depth, -head / 2], [depth, head / 2], [0, neck / 2], [-0.5, neck / 2]];
    return axis === 'x'
        ? local.map(([u, v]) => [s + u, c + v])
        : local.map(([u, v]) => [c - v, s + u]); // turned a quarter, still counter-clockwise
}
