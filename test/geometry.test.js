// The generators produce valid solids of the right size. Run with: npm test
import './setup.js';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binSolid, buildBin, binDimensions } from '../src/geometry/bin.js';
import { BASEPLATE_DEFAULTS, buildBaseplate, baseplateHeight, baseplatePlan, wholePlate } from '../src/geometry/baseplate.js';
import { SPEC } from '../src/geometry/spec.js';
import { buildCutout } from '../src/geometry/cutout.js';
import { build, kernel, toMesh } from '../src/geometry/kernel.js';
import { box, cylinder, stackedHull } from '../src/geometry/shapes.js';

const near = (a, b, tolerance = 0.02) => assert.ok(Math.abs(a - b) <= tolerance, `${a} is not ${b}`);
const size = (mesh) => mesh.bounds.max.map((v, i) => v - mesh.bounds.min[i]);

test('a 1 x 1 x 3 bin is 41.5 x 41.5 mm, 21 mm high plus the 4.4 mm lip', () => {
    const mesh = buildBin({ cellsX: 1, cellsY: 1, heightUnits: 3 });
    const [x, y, z] = size(mesh);
    near(x, 41.5);
    near(y, 41.5);
    near(z, 21 + 4.4);
    near(mesh.bounds.min[2], 0);
});

test('a 3 x 2 bin is 125.5 x 83.5 mm', () => {
    const [x, y] = size(buildBin({ cellsX: 3, cellsY: 2, heightUnits: 4 }));
    near(x, 125.5);
    near(y, 83.5);
});

test('every bin option gives one closed solid (genus 0, no holes through)', () => {
    const variants = [
        { stackingLip: false },
        { compartmentsX: 3, compartmentsY: 2 },
        { scoopRadius: 10, labelTab: true, compartmentsY: 2 },
        { bottomHoles: 'magnet+screw' },
        { wallThickness: 3, cellsX: 1 },
        { solid: true },
    ];
    for (const v of variants) {
        const m = buildBin(v);
        assert.ok(m.triangles > 100, JSON.stringify(v));
        assert.ok(m.volume > 0, JSON.stringify(v));
        assert.equal(m.genus, 0, JSON.stringify(v));
    }
});

test('dividers add material, a scoop adds material, holes remove it', () => {
    const plain = buildBin({}).volume;
    assert.ok(buildBin({ compartmentsX: 3 }).volume > plain);
    assert.ok(buildBin({ scoopRadius: 10 }).volume > plain);
    assert.ok(buildBin({ labelTab: true }).volume > plain);
    assert.ok(buildBin({ bottomHoles: 'magnet' }).volume < plain);
});

test('a stacked hull of a 45° chamfer has the volume of a frustum', () => {
    const volume = build(() => stackedHull({ width: 20, depth: 20, radius: 0.01 }, [[0, 0], [5, 5]]).volume());
    // A square frustum 20 -> 10 over 5 mm: h/3 (A1 + A2 + sqrt(A1 A2))
    near(volume, (5 / 3) * (400 + 100 + 200), 0.5);
});

test('a 4 x 3 baseplate is 168 x 126 mm and 4.65 mm high', () => {
    const { pieces, plan } = buildBaseplate({ cellsX: 4, cellsY: 3, split: false });
    assert.equal(pieces.length, 1);
    const [x, y, z] = size(pieces[0].mesh);
    near(x, 168);
    near(y, 126);
    near(z, 4.65);
    assert.equal(plan.width, 168);
    assert.equal(pieces[0].mesh.genus, 12); // an open baseplate: one hole through per cell
});

test('a drawer baseplate split for a 220 mm bed', () => {
    // 400 x 230 mm drawer, 1 mm of play: 9 x 5 cells, 10.5 mm and 9.5 mm of padding on each side
    const { pieces, plan } = buildBaseplate({ sizeMode: 'drawer', drawerWidth: 400, drawerDepth: 230, split: true, maxPrintX: 220, maxPrintY: 220, magnets: true });
    assert.equal(plan.cellsX, 9);
    assert.equal(plan.cellsY, 5);
    assert.deepEqual(plan.splitX, [3, 3, 3]);
    assert.deepEqual(plan.splitY, [3, 2]);
    assert.equal(pieces.length, 6);
    near(plan.width, 399);
    for (const { mesh } of pieces) {
        const [x, y, z] = size(mesh);
        assert.ok(x <= 220 && y <= 220, `${x} x ${y}`);
        near(z, baseplateHeight({ magnets: true }));
        assert.equal(mesh.genus, 0);
    }
});

test('a 400 x 400 mm plate splits into 4 pieces for a 256 mm bed, joined by dovetails', () => {
    const params = { sizeMode: 'drawer', drawerWidth: 400, drawerDepth: 400 }; // the defaults: split for 256 x 256 mm, dovetails
    const { pieces, plan } = buildBaseplate(params);
    const whole = buildBaseplate({ ...params, split: false }).pieces[0].mesh;
    assert.deepEqual(plan.splitX, [5, 4]);
    assert.equal(pieces.length, 4);
    for (const { mesh } of pieces) {
        const [x, y] = size(mesh);
        assert.ok(x <= 256 && y <= 256, `${x} x ${y}`);
    }
    // The front-left piece gives tabs on its right and back: it sticks out of its cells by the tab's depth
    const first = pieces[0];
    near(first.mesh.bounds.max[0], (first.piece.cellsX * 42) / 2 + 2 - 0.1, 0.05);
    // The pieces hold the whole plate but the clearance: 2 seams of 399 mm, 0.2 mm wide, 4.65 mm high
    const sum = pieces.reduce((s, { mesh }) => s + mesh.volume, 0);
    const clearance = 2 * 399 * 0.2 * 4.65;
    near(whole.volume - sum, clearance, clearance * 0.1);
});

test('a cutout bin is lighter than the solid block it is cut from', () => {
    const solid = buildBin({ cellsX: 2, cellsY: 2, heightUnits: 4, solid: true, floorThickness: 0.5 }).volume;
    const cut = buildCutout({});
    assert.ok(cut.volume < solid - 1000, `${cut.volume} vs ${solid}`);
});

test('build() frees what it creates', () => {
    const { Manifold } = kernel();
    const mesh = build(() => toMesh(Manifold.cube([1, 2, 3])));
    near(mesh.volume, 6);
});

test('a layout shares one mesh between identical bins, and places them on the cells', async () => {
    const { layoutScene } = await import('../src/geometry/scenes.js');
    const scene = layoutScene({
        baseplate: { cellsX: 4, cellsY: 2 },
        bins: [
            { id: 1, x: 0, y: 0, w: 1, d: 1, heightUnits: 3 },
            { id: 2, x: 1, y: 0, w: 1, d: 1, heightUnits: 3 },
            { id: 3, x: 2, y: 0, w: 2, d: 2, heightUnits: 6 },
        ],
    });
    const bins = scene.parts.filter((p) => p.role === 'bin');
    assert.equal(bins.length, 2);
    assert.deepEqual(bins[0].instances.map((i) => i[0]), [-63, -21]);
    assert.deepEqual(bins[1].instances[0].slice(0, 2), [42, 0]);
    assert.equal(scene.info.bins, 3);
});

// Every placed part's bounding box, with its bed
const placed = (parts) => parts.flatMap((part) => part.instances.map(([x, y, z], i) => {
    const { min, max } = part.mesh.bounds;
    return { bed: part.beds?.[i], min: [min[0] + x, min[1] + y, min[2] + z], max: [max[0] + x, max[1] + y, max[2] + z] };
}));
const apart = (a, b) => a.max[0] <= b.min[0] + 1e-6 || b.max[0] <= a.min[0] + 1e-6 || a.max[1] <= b.min[1] + 1e-6 || b.max[1] <= a.min[1] + 1e-6;

test('as printed, a layout lies flat on its beds: every part on z = 0, inside its bed, none overlapping', async () => {
    const { layoutScene } = await import('../src/geometry/scenes.js');
    const { printLayout, bedScenes } = await import('../src/geometry/printlayout.js');
    // A 600 x 400 mm drawer full of bins: far more than one 256 mm bed
    const bins = [];
    for (let y = 0; y < 9; y += 3) for (let x = 0; x < 14; x += 2) bins.push({ id: bins.length + 1, x, y, w: 2, d: 3, heightUnits: 3 });
    const scene = layoutScene({ baseplate: { sizeMode: 'drawer', drawerWidth: 600, drawerDepth: 400, split: true, maxPrintX: 256, maxPrintY: 256 }, bins });
    const { parts, beds } = printLayout(scene.parts, { bedWidth: 256, bedDepth: 256 });
    assert.ok(beds.length > 1, `${beds.length} bed(s)`);
    assert.ok(beds.every((b) => !b.oversize));
    const boxes = placed(parts);
    assert.equal(boxes.length, scene.parts.reduce((n, p) => n + p.instances.length, 0));
    for (const b of boxes) {
        const bed = beds[b.bed];
        near(b.min[2], 0);
        assert.ok(b.min[0] >= bed.x - 1e-6 && b.max[0] <= bed.x + bed.width + 1e-6, `a part passes the side of bed ${b.bed}`);
        assert.ok(b.min[1] >= bed.y - 1e-6 && b.max[1] <= bed.y + bed.depth + 1e-6, `a part passes the back of bed ${b.bed}`);
    }
    for (let i = 0; i < boxes.length; i++) for (let j = i + 1; j < boxes.length; j++) assert.ok(apart(boxes[i], boxes[j]), `parts ${i} and ${j} overlap`);
    // The same meshes, keys and ids: only the placement changes
    parts.forEach((part, i) => {
        assert.equal(part.mesh, scene.parts[i].mesh);
        assert.equal(part.key, scene.parts[i].key);
        assert.deepEqual(part.ids, scene.parts[i].ids);
    });
    // For the downloads, each bed in its own coordinates: every part once, all inside 0..256
    const perBed = bedScenes({ parts, beds });
    assert.equal(perBed.length, beds.length);
    const local = perBed.flatMap((b) => placed(b.parts));
    assert.equal(local.length, boxes.length);
    for (const b of local) assert.ok(b.min[0] >= -1e-6 && b.max[0] <= 256 + 1e-6 && b.min[1] >= -1e-6 && b.max[1] <= 256 + 1e-6);
});

test('as printed, a part bigger than the bed gets a bed of its own, marked oversize', async () => {
    const { printLayout } = await import('../src/geometry/printlayout.js');
    const box = (w, d) => ({ key: `${w}x${d}`, mesh: { bounds: { min: [-w / 2, -d / 2, 0], max: [w / 2, d / 2, 10] } }, instances: [[0, 0, 0]] });
    const { beds, parts } = printLayout([box(300, 100), box(50, 50), box(50, 50)], { bedWidth: 256, bedDepth: 256 });
    assert.equal(beds.length, 2);
    assert.equal(beds[parts[0].beds[0]].oversize, true);
    assert.equal(parts[1].beds[0], parts[2].beds[0]); // the two small ones share the other bed
});

// What a honeycomb took out of a solid, measured by volume in a region (a bounding box would pick up slivers)
const takenIn = (plain, honey, region) => plain.subtract(honey).intersect(region).volume();

test('a honeycomb floor: one valid plate, much lighter than the flat floor, the same outside, magnets and seams whole', () => {
    build(() => {
        for (const extra of [{}, { magnets: true }, { screws: true }]) {
            const params = { ...BASEPLATE_DEFAULTS, cellsX: 4, cellsY: 3, bottom: 'flat', split: false, ...extra };
            const plain = wholePlate(baseplatePlan(params), { ...params });
            const honey = wholePlate(baseplatePlan(params), { ...params, honeycomb: true });
            assert.equal(honey.status(), 'NoError');
            assert.equal(honey.decompose().length, 1);
            assert.ok(honey.volume() < plain.volume() * 0.85, `lighter: ${honey.volume()} of ${plain.volume()}`);
            const [a, b] = [plain.boundingBox(), honey.boundingBox()];
            for (const k of [0, 1, 2]) { near(a.min[k], b.min[k]); near(a.max[k], b.max[k]); }
            const o = SPEC.holeOffset, floor = honey.boundingBox().max[2] - SPEC.socket.height;
            if (extra.magnets) {
                for (const [x, y] of [[21 + o, o], [21 - o, -o], [-63 + o, 42 - o], [63 - o, 42 + o]]) { // corners of cells (21, 0), (-63, 42), (63, 42)
                    assert.equal(takenIn(plain, honey, cylinder(SPEC.magnet.diameter + 2, x, y, -1, floor + 1)) < 0.01, true, 'a magnet pocket stays whole');
                }
            }
            if (extra.screws) for (const [x, y] of [[21, 0], [-63, 42], [63, -42]]) assert.ok(takenIn(plain, honey, cylinder(8, x, y, -1, floor + 1)) < 0.01, 'a screw hole stays whole');
            // The border: nothing within 2 mm of the plate's edge
            const [W, D] = [4 * SPEC.pitch, 3 * SPEC.pitch];
            assert.ok(takenIn(plain, honey, box(-W / 2 - 1, -D / 2 - 1, -1, W / 2 + 1, -D / 2 + 2, 20)) < 0.01, 'the front edge stays whole');
        }
        // Split into pieces: the strips along the seams stay whole, so the dovetails do
        const params = { ...BASEPLATE_DEFAULTS, sizeMode: 'cells', cellsX: 12, cellsY: 3, bottom: 'flat', split: true, maxPrintX: 256, maxPrintY: 256 };
        const plan = baseplatePlan(params);
        assert.ok(plan.pieces.length > 1);
        const plain = wholePlate(plan, { ...params });
        const honey = wholePlate(plan, { ...params, honeycomb: true });
        const seam = (plan.pieces.find((q) => q.col > 0).col * SPEC.pitch) - (12 * SPEC.pitch) / 2;
        assert.ok(takenIn(plain, honey, box(seam - 4.5, -100, -1, seam + 4.5, 100, 20)) < 0.01, 'the seam stays whole');
        assert.ok(plain.volume() - honey.volume() > 5000, 'but the rest is lighter');
    });
});

test('honeycomb walls on a bin: one valid solid, lighter, the same outside, the floor, the lip and the corners whole', () => {
    build(() => {
        const params = { cellsX: 3, cellsY: 2, heightUnits: 6 };
        const plain = binSolid(params);
        const honey = binSolid({ ...params, honeycomb: true });
        assert.equal(honey.status(), 'NoError');
        assert.equal(honey.decompose().length, 1);
        assert.ok(honey.volume() < plain.volume() - 800, `lighter: ${honey.volume()} of ${plain.volume()}`);
        const [a, b] = [plain.boundingBox(), honey.boundingBox()];
        for (const k of [0, 1, 2]) { near(a.min[k], b.min[k]); near(a.max[k], b.max[k]); }
        const dim = binDimensions(params);
        const border = 4;
        assert.ok(takenIn(plain, honey, box(-200, -200, 0, 200, 200, dim.floor + border - 0.05)) < 0.01, 'the floor stays whole');
        assert.ok(takenIn(plain, honey, box(-200, -200, dim.top - border + 0.05, 200, 200, dim.lipTop + 1)) < 0.01, 'the lip stays whole');
        // The corners: within the corner radius of the bin's corners
        const [w, d] = [dim.width / 2, dim.depth / 2];
        assert.ok(takenIn(plain, honey, box(w - 4, d - 4, 0, w + 1, d + 1, 99)) < 0.01, 'a corner stays whole');
        // A solid block (the start of a cutout bin) is left alone
        assert.equal(binSolid({ ...params, solid: true, honeycomb: true }).volume(), binSolid({ ...params, solid: true }).volume());
    });
});
