// Parts are laid out on the usable part of the bed: not on the areas the printer keeps clear. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { printLayout, usableBed } from '../src/geometry/printlayout.js';
import { FORMAT, readSlicerProject, upgradeProject } from '../src/ui/slicer-project.js';
import { strToU8, zipSync } from 'fflate';

// A box of w × d × 10 mm, as a part with `count` instances
const box = (name, w, d, count) => {
    const p = new Float32Array([0, 0, 0, w, 0, 0, w, d, 0, 0, d, 0, 0, 0, 10, w, 0, 10, w, d, 10, 0, d, 10]);
    return { key: name, name, mesh: { positions: p, indices: new Uint32Array([0, 1, 2]), bounds: { min: [0, 0, 0], max: [w, d, 10] } }, instances: Array.from({ length: count }, () => [0, 0, 0]), ids: [] };
};
const CENTAURI = [[246, 0, 256, 20]]; // the front-right corner of an Elegoo Centauri Carbon 2's bed

test('usableBed: an area at the edge costs a strip off a side, the cheaper one for a corner', () => {
    assert.deepEqual(usableBed({ bedWidth: 256, bedDepth: 256 }), { x0: 0, y0: 0, width: 256, depth: 256 });
    // the corner area 10 × 20: the width loses 13 (10 + the 3 mm margin), the depth would lose 23
    assert.deepEqual(usableBed({ bedWidth: 256, bedDepth: 256, exclusions: CENTAURI }), { x0: 0, y0: 0, width: 243, depth: 256 });
    // a corner at the left: the usable part starts after it
    assert.deepEqual(usableBed({ bedWidth: 256, bedDepth: 256, exclusions: [[0, 0, 10, 20]] }), { x0: 13, y0: 0, width: 243, depth: 256 });
    // an area in the middle cannot be cut off a side: left to the layout's check
    assert.deepEqual(usableBed({ bedWidth: 256, bedDepth: 256, exclusions: [[100, 100, 120, 120]] }), { x0: 0, y0: 0, width: 256, depth: 256 });
});

test('each bed’s parts are in the middle of the plate, as one block, and clear of the exclusion area', () => {
    const blocks = (laid) => laid.beds.map((bed, b) => {
        const r = [];
        laid.parts.forEach((part) => part.instances.forEach((at, i) => {
            if (part.beds[i] !== b) return;
            const { min, max } = part.mesh.bounds;
            const [x0, y0] = [at[0] - bed.x + min[0], at[1] - bed.y + min[1]];
            r.push([x0, y0, x0 + max[0] - min[0], y0 + max[1] - min[1]]);
        }));
        return { x0: Math.min(...r.map((q) => q[0])), y0: Math.min(...r.map((q) => q[1])), x1: Math.max(...r.map((q) => q[2])), y1: Math.max(...r.map((q) => q[3])) };
    });
    // A few small parts: the block's centre is the bed's centre
    for (const block of blocks(printLayout([box('A', 60, 40, 3), box('B', 30, 20, 2)], { bedWidth: 256, bedDepth: 256 }))) {
        assert.ok(Math.abs((block.x0 + block.x1) / 2 - 128) < 0.01 && Math.abs((block.y0 + block.y1) / 2 - 128) < 0.01, `centred: ${JSON.stringify(block)}`);
    }
    // With the area at the front-right corner: the block moves as near the middle as the area allows, and keeps 3 mm from it
    const laid = printLayout([box('A', 120, 120, 1), box('B', 100, 60, 1)], { bedWidth: 256, bedDepth: 256, exclusions: CENTAURI });
    for (const block of blocks(laid)) {
        assert.ok(block.x0 > 1 && block.y0 > 1, 'not at the front-left corner');
        assert.ok(!(block.x1 > 243 && block.y0 < 23), 'clear of the area');
    }
    // A part bigger than the bed stays where it is, on a bed of its own
    const big = printLayout([box('Big', 300, 40, 1)], { bedWidth: 256, bedDepth: 256 });
    assert.equal(big.beds[0].oversize, true);
    assert.equal(big.parts[0].instances[0][0] + big.parts[0].mesh.bounds.min[0], big.beds[0].x, 'at the bed’s corner, not moved');
});

test('printLayout keeps every part out of the exclusion area, but uses the bed all around it', () => {
    const rects = (laid) => {
        const out = [];
        laid.parts.forEach((part) => part.instances.forEach((at, i) => {
            const { min, max } = part.mesh.bounds;
            const b = laid.beds[part.beds[i]];
            const [x0, y0] = [at[0] - b.x + min[0], at[1] - b.y + min[1]];
            out.push({ name: part.name, bed: part.beds[i], x0, y0, x1: x0 + max[0] - min[0], y1: y0 + max[1] - min[1] });
        }));
        return out;
    };
    const tooClose = (r) => r.x1 > 246 - 3 && r.x0 < 256 + 3 && r.y1 > 0 - 3 && r.y0 < 20 + 3; // within the 3 mm margin of the area
    const laid = printLayout([box('A', 60, 40, 30), box('B', 250, 20, 1)], { bedWidth: 256, bedDepth: 256, exclusions: CENTAURI });
    const placed = rects(laid);
    for (const r of placed) assert.ok(!tooClose(r), `${r.name} at ${r.x0.toFixed(0)}–${r.x1.toFixed(0)} × ${r.y0.toFixed(0)}–${r.y1.toFixed(0)} is too close to the exclusion area`);
    // a part as wide as the bed fits, above the area: the strip beside the area is not given up for the whole depth
    const wide = placed.find((r) => r.name === 'B');
    assert.ok(!laid.beds[wide.bed].oversize && wide.y0 >= 23 - 1e-6 && wide.x1 <= 256 + 1e-6, `B at ${wide.x0.toFixed(0)}–${wide.x1.toFixed(0)} × ${wide.y0.toFixed(0)}`);
    assert.ok(placed.some((r) => r.name === 'A' && r.x1 > 243 && r.y0 >= 23 - 1e-6), 'parts reach the edge where the area is not');
    // no two parts overlap, or come closer than the gap
    for (let i = 0; i < placed.length; i++) for (let j = i + 1; j < placed.length; j++) {
        const [p, q] = [placed[i], placed[j]];
        if (p.bed !== q.bed) continue;
        const apart = Math.max(q.x0 - p.x1, p.x0 - q.x1, q.y0 - p.y1, p.y0 - q.y1);
        assert.ok(apart >= 4 - 1e-6, `${p.name} and ${q.name} are ${apart.toFixed(1)} mm apart`);
    }
    // a part bigger than the bed gets a bed of its own, flagged
    const big = printLayout([box('C', 300, 20, 1)], { bedWidth: 256, bedDepth: 256, exclusions: CENTAURI });
    assert.ok(big.beds[0].oversize);
    // the beds carry the areas, for the view
    assert.deepEqual(laid.beds[0].exclusions, CENTAURI);
});

test('the desk of the report (a backrest, three 125 mm modules, caps, bridges, keepers) fits on 2 beds, not 3', () => {
    // What the shelves gave: 3 beds, the last with a single module. The module goes beside the backrest, above the corner area.
    const parts = [box('Backrest', 121, 168, 1), box('Tray', 125, 125, 1), box('Dock', 125, 125, 1), box('Cup', 125, 125, 1), box('Cap', 19, 19, 4), box('Bridge', 38, 14, 4), box('Keeper', 12, 12, 12)];
    const laid = printLayout(parts, { bedWidth: 256, bedDepth: 256, exclusions: CENTAURI });
    assert.equal(laid.beds.length, 2);
    assert.ok(laid.beds.every((b) => !b.oversize));
    const onFirst = laid.parts.reduce((n, p) => n + p.beds.filter((b) => b === 0).length, 0);
    assert.ok(onFirst >= 6, `${onFirst} parts on the first bed`);
    // without the area, the same parts also take 2 beds
    assert.equal(printLayout(parts, { bedWidth: 256, bedDepth: 256 }).beds.length, 2);
});

test('a slicer project gives the areas its printer keeps clear, from the bed’s corner', () => {
    const project = (settings) => zipSync({ 'Metadata/project_settings.config': strToU8(JSON.stringify(settings)) }).buffer;
    const read = readSlicerProject(project({ printable_area: ['0x0', '256x0', '256x256', '0x256'], bed_exclude_area: ['246x0', '256x0', '256x20', '246x20'] }));
    assert.deepEqual(read.exclusions, CENTAURI);
    // a bed that does not start at the origin: the areas are from its corner
    assert.deepEqual(readSlicerProject(project({ printable_area: ['-10x-5', '190x-5', '190x95', '-10x95'], bed_exclude_area: ['180x-5', '190x-5', '190x15', '180x15'] })).exclusions, [[190, 0, 200, 20]]);
    assert.deepEqual(readSlicerProject(project({ printable_area: ['0x0', '256x0', '256x256', '0x256'] })).exclusions, []);
});

test('a project kept by an older version gets the areas the printer keeps clear, from its settings text', () => {
    const settings = { printable_area: ['0x0', '256x0', '256x256', '0x256'], bed_exclude_area: ['246x0', '256x0', '256x20', '246x20'] };
    const old = { name: 'my.3mf', label: 'Elegoo Centauri Carbon 2, 256 × 256 mm', bedWidth: 256, bedDepth: 256, config: JSON.stringify(settings) }; // no `exclusions`, no `format`
    const upgraded = upgradeProject(old);
    assert.deepEqual(upgraded.exclusions, CENTAURI);
    assert.equal(upgraded.format, FORMAT);
    assert.equal(upgraded.name, 'my.3mf', 'the rest is kept');
    assert.equal(upgradeProject(upgraded), upgraded, 'a current one is left as it is');
    assert.equal(upgradeProject(null), null);
    // settings that cannot be read: no areas, but no crash
    assert.deepEqual(upgradeProject({ ...old, config: 'not json' }).exclusions, []);
});
