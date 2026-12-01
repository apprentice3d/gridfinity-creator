// The planning algorithms are plain arithmetic: no WebAssembly needed. Run with: npm test
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { autoFill, canPlace, fitLength, planBaseplate, splitAxis } from '../src/geometry/planning.js';

test('fitLength: 7 cells (294 mm) in a 300 mm drawer with 1 mm of play: 2.5 mm of padding at each end', () => {
    assert.deepEqual(fitLength(300, 1, 'center'), { cells: 7, paddingStart: 2.5, paddingEnd: 2.5 });
    assert.deepEqual(fitLength(300, 1, 'start'), { cells: 7, paddingStart: 0, paddingEnd: 5 });
    assert.deepEqual(fitLength(300, 1, 'end'), { cells: 7, paddingStart: 5, paddingEnd: 0 });
});

test('fitLength: an exact fit has no padding', () => {
    assert.deepEqual(fitLength(169, 1), { cells: 4, paddingStart: 0, paddingEnd: 0 });
});

test('splitAxis: even pieces, not a big one and a sliver', () => {
    assert.deepEqual(splitAxis(7, 0, 0, 220), [4, 3]);
    assert.deepEqual(splitAxis(10, 0, 0, 220), [5, 5]); // 5 cells = 210 mm
    assert.deepEqual(splitAxis(11, 0, 0, 220), [4, 4, 3]);
    assert.deepEqual(splitAxis(5, 0, 0, 220), [5]);
    assert.deepEqual(splitAxis(5, 0, 0, 0), [5]); // no limit
});

test('splitAxis: the padded end gets the smaller piece', () => {
    // 5 cells, 30 mm of padding at the start, 4 cells per piece at most: the start can only take 3
    assert.deepEqual(splitAxis(5, 30, 0, 168), [2, 3]);
    // Big padding forces a third piece
    assert.deepEqual(splitAxis(6, 100, 100, 220), [2, 2, 2]);
});

test('splitAxis: a cell that cannot fit is an error', () => {
    assert.throws(() => splitAxis(3, 0, 0, 40));
});

test('planBaseplate: pieces cover the grid exactly, padding only on the outside', () => {
    const plan = planBaseplate({ sizeMode: 'drawer', drawerWidth: 500, drawerDepth: 300, fitClearance: 1, alignX: 'center', alignY: 'start', split: true, maxPrintX: 220, maxPrintY: 220 });
    assert.equal(plan.cellsX, 11);
    assert.equal(plan.cellsY, 7);
    const cells = plan.pieces.reduce((n, p) => n + p.cellsX * p.cellsY, 0);
    assert.equal(cells, 11 * 7);
    for (const piece of plan.pieces) {
        if (piece.col > 0) assert.equal(piece.padding.left, 0);
        if (piece.row > 0) assert.equal(piece.padding.front, 0);
        assert.equal(piece.padding.front, 0); // alignY 'start': the grid touches the front
    }
});

test('canPlace: inside the grid and no overlap', () => {
    const bins = [{ id: 1, x: 0, y: 0, w: 2, d: 2 }];
    assert.equal(canPlace({ x: 2, y: 0, w: 1, d: 1 }, bins, 4, 4), true);
    assert.equal(canPlace({ x: 1, y: 1, w: 1, d: 1 }, bins, 4, 4), false);
    assert.equal(canPlace({ x: 1, y: 1, w: 1, d: 1 }, bins, 4, 4, 1), true); // moving bin 1 itself
    assert.equal(canPlace({ x: 3, y: 3, w: 2, d: 1 }, bins, 4, 4), false); // out of the grid
});

test('autoFill: fills every free cell, with bins no bigger than the limit', () => {
    const bins = [{ id: 1, x: 1, y: 1, w: 2, d: 1 }];
    const added = autoFill(bins, 5, 4, 2, 2);
    const area = added.reduce((n, b) => n + b.w * b.d, 0);
    assert.equal(area, 5 * 4 - 2);
    for (const b of added) assert.ok(b.w <= 2 && b.d <= 2);
    // No overlaps between the new bins and the old ones
    const all = [...bins, ...added.map((b, i) => ({ ...b, id: 100 + i }))];
    for (const b of all) assert.ok(canPlace(b, all, 5, 4, b.id));
});
