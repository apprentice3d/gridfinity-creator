import { test } from 'node:test';
import assert from 'node:assert/strict';
import { hexagons } from '../src/geometry/honeycomb.js';

const bounds = (r) => ({ u0: Math.min(...r.map((p) => p[0])), u1: Math.max(...r.map((p) => p[0])), v0: Math.min(...r.map((p) => p[1])), v1: Math.max(...r.map((p) => p[1])) });
const centre = (r) => [r.reduce((a, p) => a + p[0], 0) / 6, r.reduce((a, p) => a + p[1], 0) / 6];
const area = (r) => r.reduce((a, p, i) => { const q = r[(i + 1) % r.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

test('hexagons: all inside the region, centred across it, resting on its bottom', () => {
    const region = { u0: 0, v0: 0, u1: 100, v1: 60, cell: 10, rib: 2 };
    const rings = hexagons(region);
    assert.ok(rings.length > 20);
    for (const r of rings) {
        const b = bounds(r);
        assert.ok(b.u0 >= -1e-9 && b.u1 <= 100 + 1e-9 && b.v0 >= -1e-9 && b.v1 <= 60 + 1e-9);
        assert.ok(area(r) > 0, 'counter-clockwise');
        assert.ok(Math.abs(b.u1 - b.u0 - 10) < 1e-9, 'across the flats');
    }
    const left = Math.min(...rings.map((r) => bounds(r).u0)), right = Math.max(...rings.map((r) => bounds(r).u1));
    assert.ok(Math.abs(left - (100 - right)) < 1e-9);
    assert.ok(Math.abs(Math.min(...rings.map((r) => bounds(r).v0))) < 1e-9);
});

test('hexagons: the ribs between neighbours are as thick as asked', () => {
    const rings = hexagons({ u0: 0, v0: 0, u1: 80, v1: 80, cell: 9, rib: 2.4 });
    const centres = rings.map(centre);
    let nearest = Infinity;
    for (let i = 0; i < centres.length; i++) for (let j = i + 1; j < centres.length; j++) nearest = Math.min(nearest, Math.hypot(centres[i][0] - centres[j][0], centres[i][1] - centres[j][1]));
    assert.ok(Math.abs(nearest - (9 + 2.4)) < 1e-9, `${nearest}`); // flat to flat, centre to centre
});

test('hexagons: under a sloped edge, and none where nothing fits', () => {
    const slope = (u) => 20 + u * 0.4; // 20 high at the left, 60 at the right
    const rings = hexagons({ u0: 0, v0: 0, u1: 100, v1: 60, cell: 8, rib: 2, top: slope });
    assert.ok(rings.length > 10);
    for (const r of rings) for (const [u, v] of r) assert.ok(v <= slope(u) + 1e-9);
    assert.deepEqual(hexagons({ u0: 0, v0: 0, u1: 5, v1: 60, cell: 8, rib: 2 }), []);
    assert.deepEqual(hexagons({ u0: 0, v0: 0, u1: 50, v1: 50, cell: 8, rib: 0 }), []);
});
