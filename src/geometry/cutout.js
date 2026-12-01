// The cutout bin: a solid bin (no pocket) with shapes cut down from its top, to hold tools, bits or parts snugly.
//
// Each shape is a 2D outline (a rounded rectangle, an ellipse, or a polygon imported from an SVG file) with a position,
// a rotation and a depth. It's extruded downwards from the top of the bin and subtracted. The cuts are trimmed to the
// inside of the walls, so a shape dragged against the edge never opens the wall.

import { SPEC } from './spec.js';
import { build, keep, kernel, toMesh } from './kernel.js';
import { BIN_DEFAULTS, binDimensions, binSolid } from './bin.js';
import { roundedBox, roundedRectPoints, unionAll } from './shapes.js';

export const CUTOUT_DEFAULTS = Object.freeze({
    cellsX: 2,
    cellsY: 2,
    heightUnits: 4,
    stackingLip: true,
    bottomHoles: 'none',
    wallThickness: 1.2,
    minFloor: 1.2,          // mm of material kept under the deepest cut
    tolerance: 0.4,         // mm added around every shape, so the object drops in without forcing
    shapes: [
        { id: 1, type: 'rect', x: -18, y: 0, width: 22, depth: 60, rotation: 0, cornerRadius: 3, cutDepth: 15 },
        { id: 2, type: 'circle', x: 20, y: 18, width: 26, depth: 26, rotation: 0, cornerRadius: 0, cutDepth: 10 },
        { id: 3, type: 'circle', x: 20, y: -18, width: 26, depth: 26, rotation: 0, cornerRadius: 0, cutDepth: 10 },
    ],
});

/** Build a cutout bin and return its mesh. */
export function buildCutout(params) {
    return build(() => toMesh(cutoutSolid(params)));
}

export function cutoutSolid(params) {
    const p = { ...CUTOUT_DEFAULTS, ...params };
    const binParams = { ...BIN_DEFAULTS, ...p, solid: true, floorThickness: 0.5 };
    const dim = binDimensions(binParams);
    let solid = binSolid(binParams);

    const deepest = dim.top - SPEC.foot.height - p.minFloor;
    const cuts = p.shapes.map((shape) => {
        const depth = Math.min(Math.max(0.2, shape.cutDepth), deepest);
        let section = shapeSection(shape);
        if (p.tolerance > 0) section = section.offset(p.tolerance, 'Round', 2, 24);
        return section.extrude(dim.lipTop - dim.top + depth + 1).translate([0, 0, dim.top - depth]);
    });
    const all = unionAll(cuts);
    if (all) {
        const inside = roundedBox(dim.width - 2 * p.wallThickness, dim.depth - 2 * p.wallThickness,
            SPEC.binCornerRadius - p.wallThickness, 0, dim.lipTop + 2);
        solid = solid.subtract(all.intersect(inside));
    }
    return solid;
}

/** The 2D outline of a shape, as [x, y] contours in bin coordinates (also used by the UI to draw the sketch). */
export function shapeContours(shape) {
    let contours;
    if (shape.type === 'circle') {
        const n = 48;
        contours = [Array.from({ length: n }, (_, i) => {
            const a = (2 * Math.PI * i) / n;
            return [(shape.width / 2) * Math.cos(a), (shape.depth / 2) * Math.sin(a)];
        })];
    } else if (shape.type === 'polygon' && shape.contours?.length) {
        // Imported outlines are stored normalised to a 1 x 1 box centred on 0, then scaled to the shape's size
        contours = shape.contours.map((c) => c.map(([x, y]) => [x * shape.width, y * shape.depth]));
    } else {
        contours = [roundedRectPoints(shape.width, shape.depth, shape.cornerRadius ?? 0, 0, 0, 6)];
    }
    const a = ((shape.rotation ?? 0) * Math.PI) / 180;
    const cos = Math.cos(a);
    const sin = Math.sin(a);
    return contours.map((c) => c.map(([x, y]) => [shape.x + x * cos - y * sin, shape.y + x * sin + y * cos]));
}

function shapeSection(shape) {
    const { CrossSection } = kernel();
    // 'EvenOdd': an inner contour of an imported outline is a hole (think of a spanner's ring)
    return keep(new CrossSection(shapeContours(shape), 'EvenOdd'));
}
