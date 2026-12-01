// The basic shapes of a Gridfinity part. Two ideas carry almost the whole standard:
//
// 1. Everything is a rounded rectangle seen from above: the bin's outline, its feet, the baseplate's sockets.
// 2. Every profile (foot, socket, stacking lip) is made of 45° chamfers and vertical bands. A 45° chamfer is the same
//    rounded rectangle, inset by the chamfer's height. So a profile is a list of "sections" (an inset at a height),
//    and the solid is the convex hull of those flat rounded rectangles. No sweeps, no lofts: a hull does it.

import { kernel, keep } from './kernel.js';

const DEFAULT_SEGMENTS = 8; // segments per quarter circle: smooth enough to print, light enough to preview

/**
 * The outline of a rounded rectangle centred on (cx, cy), as a list of [x, y] points, counter-clockwise.
 * The radius is clamped to what fits (and to at least 0.01 mm, so the shape never degenerates).
 */
export function roundedRectPoints(width, depth, radius, cx = 0, cy = 0, segments = DEFAULT_SEGMENTS) {
    const r = Math.max(0.01, Math.min(radius, width / 2 - 0.001, depth / 2 - 0.001));
    const hx = width / 2 - r;
    const hy = depth / 2 - r;
    const corners = [[hx, hy, 0], [-hx, hy, 90], [-hx, -hy, 180], [hx, -hy, 270]]; // the arcs' centres and start angles
    const points = [];
    for (const [x, y, start] of corners) {
        for (let i = 0; i <= segments; i++) {
            const a = ((start + (90 * i) / segments) * Math.PI) / 180;
            points.push([cx + x + r * Math.cos(a), cy + y + r * Math.sin(a)]);
        }
    }
    return points;
}

/** A rounded rectangle as a Manifold CrossSection (a 2D shape that can be extruded). */
export function roundedRect(width, depth, radius, cx = 0, cy = 0, segments = DEFAULT_SEGMENTS) {
    const { CrossSection } = kernel();
    return keep(new CrossSection([roundedRectPoints(width, depth, radius, cx, cy, segments)]));
}

/** A rounded-rectangle prism from z0 to z1. */
export function roundedBox(width, depth, radius, z0, z1, cx = 0, cy = 0) {
    return roundedRect(width, depth, radius, cx, cy).extrude(z1 - z0).translate([0, 0, z0]);
}

/**
 * The convex hull of stacked rounded rectangles: the tool that builds feet, sockets and lips.
 *
 * `outline` is the outer rounded rectangle { width, depth, radius, cx, cy }, and each section is [inset, z]: at height z,
 * the shape is the outline shrunk by `inset` on every side (its corner radius shrinks by the same amount, which is
 * exactly what a 45° chamfer does). A negative inset grows the outline.
 */
export function stackedHull(outline, sections) {
    const { Manifold } = kernel();
    const points = [];
    for (const [inset, z] of sections) {
        const w = outline.width - 2 * inset;
        const d = outline.depth - 2 * inset;
        const r = outline.radius - inset;
        for (const [x, y] of roundedRectPoints(w, d, r, outline.cx ?? 0, outline.cy ?? 0)) points.push([x, y, z]);
    }
    return Manifold.hull(points);
}

/** A vertical cylinder centred on (x, y), from z0 to z1. */
export function cylinder(diameter, x, y, z0, z1, segments = 32) {
    const { Manifold } = kernel();
    return Manifold.cylinder(z1 - z0, diameter / 2, diameter / 2, segments).translate([x, y, z0]);
}

/** A box from (x0, y0, z0) to (x1, y1, z1). */
export function box(x0, y0, z0, x1, y1, z1) {
    const { Manifold } = kernel();
    return Manifold.cube([x1 - x0, y1 - y0, z1 - z0]).translate([x0, y0, z0]);
}

/**
 * A prism along X, from x0 to x1, whose cross-section is a polygon of [y, z] points (counter-clockwise in the YZ
 * plane). Used for ledges and ramps that run across a bin.
 */
export function prismAlongX(pointsYZ, x0, x1) {
    const { CrossSection } = kernel();
    // Extrude the polygon along Z, then swap the axes (x, y, z) -> (z, x, y). That's a rotation, so the solid stays valid.
    return keep(new CrossSection([pointsYZ]))
        .extrude(x1 - x0)
        .warp((v) => {
            const [a, b, c] = [v[0], v[1], v[2]];
            v[0] = c + x0;
            v[1] = a;
            v[2] = b;
        });
}

/**
 * Many prisms across a bin's walls at once: `rings` are polygons of [u, v] points (counter-clockwise), the holes of a
 * honeycomb. `prismsAlongX` takes them in the YZ plane (u = y, v = z), from x0 to x1; `prismsAlongY` in the XZ plane
 * (u = x, v = z), from y0 to y1. The axis swaps are rotations, so the solids stay valid.
 */
export function prismsAlongX(rings, x0, x1) {
    const { CrossSection } = kernel();
    return keep(new CrossSection(rings, 'Positive')).extrude(x1 - x0).warp((v) => {
        const [a, b, c] = [v[0], v[1], v[2]];
        v[0] = c + x0;
        v[1] = a;
        v[2] = b;
    });
}

export function prismsAlongY(rings, y0, y1) {
    const { CrossSection } = kernel();
    return keep(new CrossSection(rings, 'Positive')).extrude(y1 - y0).warp((v) => {
        const [a, b, c] = [v[0], v[1], v[2]];
        v[0] = a;
        v[1] = y1 - c;
        v[2] = b;
    });
}

/** Union of many solids at once (much faster than adding them one by one). */
export function unionAll(solids) {
    const { Manifold } = kernel();
    const list = solids.filter(Boolean);
    if (list.length === 0) return null;
    if (list.length === 1) return list[0];
    return Manifold.union(list);
}
