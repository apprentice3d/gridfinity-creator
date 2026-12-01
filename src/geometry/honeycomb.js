// A honeycomb of hexagonal holes, laid out in a 2D region: for lightening walls, floors and bases. The hexagons have a
// vertex pointing up and down (flats on the left and right), so on a wall printed standing up every hole closes in a
// point: nothing to bridge, no support. Pure maths, no geometry kernel: the pages turn the rings into holes.
//
//   hexagons({ u0, v0, u1, v1, cell, rib, top })  ->  [ring, ring, ...]   each ring: 6 [u, v] points, counter-clockwise
//
// `cell` is the hole's size across its flats, `rib` the material between two holes. The region is where the holes may
// be (the caller has already left its border); a hole is kept only if all of it is inside, and under `top(u)` if given
// (a sloped edge). The holes are centred across the region, and rest on its bottom edge.

const SQRT3 = Math.sqrt(3);

export function hexagons({ u0, v0, u1, v1, cell, rib, top = null }) {
    if (!(cell > 0) || !(rib > 0) || !(u1 > u0) || !(v1 > v0)) return [];
    const radius = cell / SQRT3;      // centre to vertex
    const pitch = cell + rib;         // between neighbours in a row
    const rowStep = (pitch * SQRT3) / 2;
    const centres = [];
    for (let row = 0; ; row++) {
        const v = v0 + radius + row * rowStep;
        if (v + radius > v1 + 1e-9) break;
        for (let u = u0 + cell / 2 + (row % 2 ? pitch / 2 : 0); u + cell / 2 <= u1 + 1e-9; u += pitch) {
            centres.push([u, v]);
        }
    }
    const ring = ([u, v]) => Array.from({ length: 6 }, (_, k) => {
        const a = ((90 + 60 * k) * Math.PI) / 180;
        return [u + radius * Math.cos(a), v + radius * Math.sin(a)];
    });
    const rings = centres.map(ring).filter((r) => !top || r.every(([u, v]) => v <= top(u) + 1e-9));
    if (!rings.length) return [];
    // Centre them across the region: the same room on the left as on the right
    const lefts = rings.map((r) => Math.min(...r.map((p) => p[0]))), rights = rings.map((r) => Math.max(...r.map((p) => p[0])));
    const shift = (u1 - Math.max(...rights) - (Math.min(...lefts) - u0)) / 2;
    // ...unless a sloped edge would no longer hold them
    const moved = rings.map((r) => r.map(([u, v]) => [u + shift, v]));
    return !top || moved.every((r) => r.every(([u, v]) => v <= top(u) + 1e-9)) ? moved : rings;
}
