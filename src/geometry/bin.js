// The bin generator. A bin is built in 6 steps, each a solid added to or cut from the previous:
//
//   1. the body:      a rounded box, from the top of the feet to the top of the walls (and of the lip)
//   2. the feet:      one stacked hull per grid cell, under the body
//   3. the pocket:    the inside, cut out of the body (with the stacking lip's profile at the top)
//   4. the inserts:   dividers, scoops and label tabs, added inside the pocket
//   5. the holes:     magnets and screws, cut from the bottom of the feet
//   6. (cutout bins)  shapes cut down from the top of a solid bin, see cutout.js
//
// Coordinates: the bin is centred on x = y = 0, and z = 0 is the bottom of its feet. "Front" is -y.

import { SPEC, binSize, cellCentres } from './spec.js';
import { build, toMesh } from './kernel.js';
import { box, cylinder, prismAlongX, prismsAlongX, prismsAlongY, roundedBox, stackedHull, unionAll } from './shapes.js';
import { hexagons } from './honeycomb.js';

export const BIN_DEFAULTS = Object.freeze({
    cellsX: 2,
    cellsY: 1,
    heightUnits: 6,
    stackingLip: true,
    wallThickness: 1.2,
    floorThickness: 1.0,
    compartmentsX: 1,
    compartmentsY: 1,
    dividerThickness: 1.2,
    dividerHeight: 100,     // % of the inside height
    scoopRadius: 0,         // mm, 0 = no scoop
    labelTab: false,
    labelDepth: 12,         // mm, how far the tab reaches into the compartment
    bottomHoles: 'none',    // 'none' | 'magnet' | 'screw' | 'magnet+screw'
    solid: false,           // no pocket: the starting block of a cutout bin
    honeycomb: false,       // hexagonal windows through the outside walls (see honeycombWalls)
    honeyCell: 10,          // mm, a hole across its flats
    honeyRib: 2,            // mm, the material between two holes
    honeyBorder: 4,         // mm, left solid at the floor, the lip and the corners
});

/** The key dimensions of a bin, without building it (also used by the UI and the layout editor). */
export function binDimensions(params) {
    const p = { ...BIN_DEFAULTS, ...params };
    const width = binSize(p.cellsX);
    const depth = binSize(p.cellsY);
    const top = p.heightUnits * SPEC.heightUnit;          // the top of the walls
    const floor = SPEC.foot.height + p.floorThickness;    // the inside floor
    const lipTop = top + (p.stackingLip ? SPEC.lip.height : 0);
    return { width, depth, top, floor, lipTop, height: lipTop };
}

/** Build a bin and return its mesh. */
export function buildBin(params) {
    return build(() => toMesh(binSolid(params)));
}

/** The bin as a Manifold solid. Call it inside build(). */
export function binSolid(params) {
    const p = { ...BIN_DEFAULTS, ...params };
    const dim = binDimensions(p);
    if (dim.floor >= dim.top - 0.4) throw new Error('The bin is too low for its floor: add height units or thin the floor');

    const outline = { width: dim.width, depth: dim.depth, radius: SPEC.binCornerRadius };

    // 1. The body
    let solid = roundedBox(dim.width, dim.depth, SPEC.binCornerRadius, SPEC.foot.height, dim.lipTop);

    // 2. The feet: one per cell, each a hull of 4 sections (bottom chamfer, vertical band, top chamfer)
    solid = unionAll([solid, ...feet(p.cellsX, p.cellsY)]);

    // 3. The pocket
    const cavity = pocket(outline, dim, p);
    if (cavity) solid = solid.subtract(cavity);

    // 4. Dividers, scoops and label tabs, trimmed so they never poke through the rounded corners
    if (!p.solid) {
        const inserts = unionAll([...dividers(dim, p), ...scoops(dim, p), ...labelTabs(dim, p)]);
        if (inserts) {
            const clip = roundedBox(dim.width - p.wallThickness, dim.depth - p.wallThickness,
                SPEC.binCornerRadius - p.wallThickness / 2, dim.floor - 0.01, dim.top);
            solid = solid.add(inserts.intersect(clip));
        }
    }

    // 4b. Honeycomb windows through the walls (not in the solid block of a cutout bin)
    if (p.honeycomb && !p.solid) {
        const windows = honeycombWalls(dim, p);
        if (windows.length) solid = solid.subtract(unionAll(windows));
    }

    // 5. Magnet and screw holes
    const holes = bottomHoles(p.cellsX, p.cellsY, p.bottomHoles, -0.01, dim.floor - 0.6);
    if (holes) solid = solid.subtract(holes);

    return solid;
}

/**
 * Hexagonal windows through the four outside walls, as solids to subtract. They keep `honeyBorder` away from the floor
 * and the stacking lip, and stay on the flat part of each wall (the corners are solid). A 1 x 1 bin has little flat
 * wall: this is for the bigger ones. Each window is cut just through the wall.
 */
function honeycombWalls(dim, p) {
    const r = SPEC.binCornerRadius + 1;
    const z0 = dim.floor + p.honeyBorder, z1 = dim.top - p.honeyBorder;
    const options = { v0: z0, v1: z1, cell: p.honeyCell, rib: p.honeyRib };
    const along = (half) => ({ u0: -(half - r), u1: half - r, ...options }); // the flat part of a wall of this half-length
    const reach = p.wallThickness + 0.02; // from the outside in, to just inside the pocket
    const windows = [];
    const sides = hexagons(along(dim.depth / 2));   // the walls at x = +-width/2: holes in the YZ plane
    if (sides.length) windows.push(prismsAlongX(sides, -dim.width / 2 - 1, -dim.width / 2 + reach), prismsAlongX(sides, dim.width / 2 - reach, dim.width / 2 + 1));
    const ends = hexagons(along(dim.width / 2));    // the walls at y = +-depth/2: holes in the XZ plane
    if (ends.length) windows.push(prismsAlongY(ends, -dim.depth / 2 - 1, -dim.depth / 2 + reach), prismsAlongY(ends, dim.depth / 2 - reach, dim.depth / 2 + 1));
    return windows;
}

/** The feet of a bin of cellsX x cellsY cells: one per cell, so a bin sits in the sockets of any baseplate. */
export function feet(cellsX, cellsY) {
    const size = binSize(1); // 41.5 mm: each foot has the outline of a 1 x 1 bin
    const { bottomChamfer, vertical, topChamfer, height } = SPEC.foot;
    // [inset, z] from the bottom up. The last section reaches 0.2 mm into the body, so the union overlaps.
    const sections = [
        [bottomChamfer + topChamfer, 0],                    // 35.6 mm wide at the bottom
        [topChamfer, bottomChamfer],                        // 45° out to 37.2 mm
        [topChamfer, bottomChamfer + vertical],             // straight up
        [0, height],                                        // 45° out to 41.5 mm
        [0, height + 0.2],
    ];
    const result = [];
    for (const cx of cellCentres(cellsX)) {
        for (const cy of cellCentres(cellsY)) {
            result.push(stackedHull({ width: size, depth: size, radius: SPEC.binCornerRadius, cx, cy }, sections));
        }
    }
    return result;
}

// The inside of the bin. With a stacking lip, the top of the pocket has the lip's profile (the socket's profile,
// so another bin's feet sit in it), and a 45° slope under the lip makes it printable without supports.
function pocket(outline, dim, p) {
    const wall = p.wallThickness;
    if (!p.stackingLip) {
        if (p.solid) return null;
        return stackedHull(outline, [[wall, dim.top + 1], [wall, dim.floor]]);
    }

    const { topChamfer, vertical, depth } = SPEC.lip;
    const lipCavity = stackedHull(outline, [
        [0.2, dim.lipTop + 0.01],                           // a 0.2 mm flat on top: a perfectly sharp edge would break
        [topChamfer, dim.lipTop - topChamfer],
        [topChamfer, dim.lipTop - topChamfer - vertical],
        [depth, dim.top],                                   // 2.6 mm inside the outer wall
    ]);
    if (p.solid) return lipCavity;

    let below;
    if (wall < depth) {
        // From the lip's inner edge, slope out at 45° to the wall, then straight down to the floor
        const slope = Math.min(depth - wall, dim.top - dim.floor);
        const inset = depth - slope;
        below = stackedHull(outline, [[depth, dim.top], [inset, dim.top - slope], [inset, dim.floor]]);
    } else {
        below = stackedHull(outline, [[wall, dim.top + 0.01], [wall, dim.floor]]);
    }
    return unionAll([lipCavity, below]);
}

// The compartments: n compartments of equal size, separated by n - 1 walls of the divider thickness.
// Returns the positions where each compartment starts, along one axis of the inside.
function compartments(inner, count, thickness) {
    const size = (inner - (count - 1) * thickness) / count;
    return { size, starts: Array.from({ length: count }, (_, i) => -inner / 2 + i * (size + thickness)) };
}

function insideTop(dim, p) {
    // With a lip, keep 0.5 mm under its bottom: the feet of a stacked bin come down to 0.35 mm under it
    const max = p.stackingLip ? dim.top - 0.5 : dim.top;
    return dim.floor + (max - dim.floor) * Math.min(100, Math.max(0, p.dividerHeight)) / 100;
}

function dividers(dim, p) {
    const t = p.dividerThickness;
    const innerW = dim.width - 2 * p.wallThickness;
    const innerD = dim.depth - 2 * p.wallThickness;
    const z1 = insideTop(dim, p);
    const result = [];
    const cols = compartments(innerW, p.compartmentsX, t);
    for (let i = 1; i < p.compartmentsX; i++) {
        const x = cols.starts[i] - t;
        result.push(box(x, -dim.depth / 2, dim.floor - 0.01, x + t, dim.depth / 2, z1));
    }
    const rows = compartments(innerD, p.compartmentsY, t);
    for (let j = 1; j < p.compartmentsY; j++) {
        const y = rows.starts[j] - t;
        result.push(box(-dim.width / 2, y, dim.floor - 0.01, dim.width / 2, y + t, z1));
    }
    return result;
}

// A scoop is a concave quarter-round ramp along the front of each row of compartments: coins and screws slide out.
function scoops(dim, p) {
    if (p.scoopRadius <= 0) return [];
    const innerD = dim.depth - 2 * p.wallThickness;
    const rows = compartments(innerD, p.compartmentsY, p.dividerThickness);
    const r = Math.min(p.scoopRadius, rows.size * 0.8, insideTop(dim, p) - dim.floor);
    const z0 = dim.floor;
    const segments = 16;
    return rows.starts.map((yFront) => {
        // In the YZ plane: a square r x r against the front wall, minus the circle of radius r centred on its far corner
        const points = [[yFront - 1, z0 - 0.01], [yFront + r, z0 - 0.01]];
        for (let i = 0; i <= segments; i++) {
            const a = -Math.PI / 2 - (Math.PI / 2) * (i / segments); // from straight down to straight back
            points.push([yFront + r + r * Math.cos(a), z0 + r + r * Math.sin(a)]);
        }
        points.push([yFront - 1, z0 + r]);
        return prismAlongX(points, -dim.width / 2, dim.width / 2);
    });
}

// A label tab is a ledge along the back of each row of compartments, with a 45° underside so it prints unsupported.
function labelTabs(dim, p) {
    if (!p.labelTab) return [];
    const innerD = dim.depth - 2 * p.wallThickness;
    const rows = compartments(innerD, p.compartmentsY, p.dividerThickness);
    const top = p.stackingLip ? dim.top - 0.5 : dim.top;
    const thickness = 1.2;
    const reach = Math.min(p.labelDepth, rows.size * 0.8, top - thickness - dim.floor - 1);
    if (reach <= 1) return [];
    return rows.starts.map((yFront) => {
        const yBack = yFront + rows.size;
        return prismAlongX([
            [yBack + 1, top],
            [yBack - reach, top],
            [yBack - reach, top - thickness],
            [yBack + 1, top - thickness - reach - 1],
        ], -dim.width / 2, dim.width / 2);
    });
}

/** Magnet and/or screw holes at the 4 corners of every cell, cut from z = 0. Screw holes stop at `maxDepth`, so they
 *  never come out through the floor. */
export function bottomHoles(cellsX, cellsY, style, z0 = -0.01, maxDepth = Infinity) {
    if (!style || style === 'none') return null;
    const holes = [];
    const o = SPEC.holeOffset;
    for (const cx of cellCentres(cellsX)) {
        for (const cy of cellCentres(cellsY)) {
            for (const [dx, dy] of [[o, o], [-o, o], [-o, -o], [o, -o]]) {
                if (style.includes('magnet')) holes.push(cylinder(SPEC.magnet.diameter, cx + dx, cy + dy, z0, SPEC.magnet.depth));
                if (style.includes('screw')) holes.push(cylinder(SPEC.screw.diameter, cx + dx, cy + dy, z0, Math.min(SPEC.screw.depth, maxDepth), 16));
            }
        }
    }
    return unionAll(holes);
}
