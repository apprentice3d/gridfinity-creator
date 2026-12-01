import { test } from 'node:test';
import assert from 'node:assert/strict';
import { flattenPath } from '../src/ui/svg-path.js';

const area = (ring) => ring.reduce((a, p, i) => { const q = ring[(i + 1) % ring.length]; return a + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;
const box = (ring) => [Math.min(...ring.map((p) => p[0])), Math.min(...ring.map((p) => p[1])), Math.max(...ring.map((p) => p[0])), Math.max(...ring.map((p) => p[1]))];
const near = (a, b, tol = 0.02) => assert.ok(Math.abs(a - b) <= tol, `${a} is not ${b}`);

test('flattenPath: lines, absolute and relative, and several subpaths', () => {
    const rings = flattenPath('M0 0 H10 V10 H0 Z m20 0 l10 0 0 10 -10 0z');
    assert.equal(rings.length, 2);
    near(Math.abs(area(rings[0])), 100);
    assert.deepEqual(box(rings[1]), [20, 0, 30, 10]); // the relative move starts from the first ring's start
});

test('flattenPath: curves and arcs follow their shapes', () => {
    // A circle of radius 10 from two arcs, with the compact flags editors write ("01")
    const [circle] = flattenPath('M-10,0a10,10 0 01 20,0 10,10 0 1,1 -20,0z', 0.01);
    near(Math.abs(area(circle)), Math.PI * 100, 1);
    box(circle).forEach((v, i) => near(v, [-10, -10, 10, 10][i], 0.05));
    // A cubic, then a smooth one mirroring its control point: symmetric, from 0 to 20
    const [wave] = flattenPath('M0 0 C0 10 10 10 10 0 S20 -10 20 0');
    near(wave[wave.length - 1][0], 20, 1e-9);
    near(Math.max(...wave.map((p) => p[1])), 7.5, 0.05);
    near(Math.min(...wave.map((p) => p[1])), -7.5, 0.05);
    // Quadratics, and a smooth one
    const [q] = flattenPath('M0 0 Q5 10 10 0 T20 0');
    near(Math.max(...q.map((p) => p[1])), 5, 0.05);
    near(Math.min(...q.map((p) => p[1])), -5, 0.05);
});

test('flattenPath: a long path reads fast', () => {
    const d = 'M0 0 ' + Array.from({ length: 20000 }, (_, k) => `c1 1 2 1 3 0`).join(' ') + ' z';
    const t0 = performance.now();
    const [ring] = flattenPath(d, 0.1);
    assert.ok(performance.now() - t0 < 1000);
    near(ring[ring.length - 1][0], 60000, 1e-6);
});

test('flattenPath: unreadable data says so', () => {
    assert.throws(() => flattenPath('M0 0 L10 x'), /Unreadable/);
});
