// The planning algorithms: plain arithmetic on grid cells, with no geometry, so they're easy to test and to explain.
//
//   fitLength()      how many 42 mm cells fit in a drawer, and what's left over as padding
//   splitAxis()      how to cut a row of cells into pieces that fit on the printer's bed
//   planBaseplate()  both, in 2 dimensions: the list of baseplate pieces to print
//   autoFill()       fill the empty cells of a layout with bins, biggest first

import { SPEC } from './spec.js';

const MIN_PADDING = 0.3; // mm: thinner than this, a padding strip isn't worth printing

/**
 * Fit grid cells along a drawer of `length` mm, keeping `clearance` mm of play in total.
 * `align` places the grid: 'center' splits the leftover between both ends, 'start' puts it all at the end
 * (the grid touches the start), 'end' the opposite.
 */
export function fitLength(length, clearance = 1, align = 'center') {
    const usable = length - clearance;
    const cells = Math.floor(usable / SPEC.pitch + 1e-9);
    const leftover = Math.max(0, usable - cells * SPEC.pitch);
    let start = align === 'start' ? 0 : align === 'end' ? leftover : leftover / 2;
    let end = leftover - start;
    if (start < MIN_PADDING) start = 0;
    if (end < MIN_PADDING) end = 0;
    return { cells, paddingStart: round(start), paddingEnd: round(end) };
}

/**
 * Split `cells` cells into the fewest pieces that each fit in `maxLength` mm, as evenly as possible.
 * The first piece also carries `padStart` mm of padding, and the last one `padEnd` mm.
 * Returns the number of cells of each piece, e.g. splitAxis(7, 0, 0, 220) -> [4, 3] (not [5, 2]).
 *
 * For k pieces, each piece has a capacity: the cells that fit with its padding. If the capacities add up to the
 * cells, we "pour" the cells one at a time into the emptiest piece that still has room (ties go to the pieces without
 * padding, so the padded ends get the smaller share). That's as even as the capacities allow.
 */
export function splitAxis(cells, padStart, padEnd, maxLength) {
    if (!(maxLength > 0)) return [cells];
    for (let k = 1; k <= cells; k++) {
        const padding = Array.from({ length: k }, (_, i) => (i === 0 ? padStart : 0) + (i === k - 1 ? padEnd : 0));
        const capacity = padding.map((pad) => Math.floor((maxLength - pad) / SPEC.pitch + 1e-9));
        if (capacity.some((c) => c < 1)) continue;
        if (capacity.reduce((a, b) => a + b, 0) < cells) continue;

        const sizes = new Array(k).fill(0);
        for (let n = 0; n < cells; n++) {
            let best = -1;
            for (let i = 0; i < k; i++) {
                if (sizes[i] >= capacity[i]) continue;
                if (best < 0 || sizes[i] < sizes[best] || (sizes[i] === sizes[best] && padding[i] < padding[best])) best = i;
            }
            sizes[best]++;
        }
        return sizes;
    }
    throw new Error(`One cell and its padding don't fit in ${maxLength} mm: increase the print size`);
}

/**
 * Plan a baseplate: its grid, its padding and the pieces to print.
 *
 * In 'cells' mode the grid is cellsX x cellsY with no padding. In 'drawer' mode, the grid and the padding are fitted
 * to the drawer. Each piece is { col, row, cellsX, cellsY, padding: { left, right, front, back }, centre: [x, y] },
 * where `centre` is the centre of the piece's cells in the world, which has the whole grid centred on (0, 0).
 */
export function planBaseplate(p) {
    let cellsX, cellsY, padding;
    if (p.sizeMode === 'drawer') {
        const fx = fitLength(p.drawerWidth, p.fitClearance, p.alignX);
        const fy = fitLength(p.drawerDepth, p.fitClearance, p.alignY);
        cellsX = fx.cells;
        cellsY = fy.cells;
        padding = { left: fx.paddingStart, right: fx.paddingEnd, front: fy.paddingStart, back: fy.paddingEnd };
        if (cellsX < 1 || cellsY < 1) throw new Error('The drawer is smaller than one 42 mm cell');
    } else {
        cellsX = p.cellsX;
        cellsY = p.cellsY;
        padding = { left: 0, right: 0, front: 0, back: 0 };
    }

    const splitX = p.split ? splitAxis(cellsX, padding.left, padding.right, p.maxPrintX) : [cellsX];
    const splitY = p.split ? splitAxis(cellsY, padding.front, padding.back, p.maxPrintY) : [cellsY];

    const pieces = [];
    let row = 0;
    splitY.forEach((ny, j) => {
        let col = 0;
        splitX.forEach((nx, i) => {
            pieces.push({
                col, row, cellsX: nx, cellsY: ny,
                index: [i, j],
                padding: {
                    left: i === 0 ? padding.left : 0,
                    right: i === splitX.length - 1 ? padding.right : 0,
                    front: j === 0 ? padding.front : 0,
                    back: j === splitY.length - 1 ? padding.back : 0,
                },
                centre: [
                    (col + nx / 2 - cellsX / 2) * SPEC.pitch,
                    (row + ny / 2 - cellsY / 2) * SPEC.pitch,
                ],
            });
            col += nx;
        });
        row += ny;
    });

    const width = cellsX * SPEC.pitch + padding.left + padding.right;
    const depth = cellsY * SPEC.pitch + padding.front + padding.back;
    return { cellsX, cellsY, padding, splitX, splitY, pieces, width: round(width), depth: round(depth) };
}

/** True when the rectangle { x, y, w, d } (in cells) is inside the grid and overlaps none of `bins`. */
export function canPlace(rect, bins, cols, rows, ignoreId = null) {
    if (rect.x < 0 || rect.y < 0 || rect.w < 1 || rect.d < 1 || rect.x + rect.w > cols || rect.y + rect.d > rows) return false;
    return !bins.some((b) => b.id !== ignoreId &&
        rect.x < b.x + b.w && b.x < rect.x + rect.w && rect.y < b.y + b.d && b.y < rect.y + rect.d);
}

/**
 * Fill the free cells of a cols x rows grid with new bins, none bigger than maxW x maxD.
 * Greedy: scan the cells row by row; at each free cell, grow a bin to the right as far as possible, then towards the
 * back as far as the whole width stays free. Returns the new rectangles { x, y, w, d }.
 */
export function autoFill(bins, cols, rows, maxW = 3, maxD = 3) {
    const taken = Array.from({ length: rows }, () => new Array(cols).fill(false));
    for (const b of bins) {
        for (let y = b.y; y < b.y + b.d; y++) for (let x = b.x; x < b.x + b.w; x++) if (taken[y]?.[x] !== undefined) taken[y][x] = true;
    }
    const added = [];
    for (let y = 0; y < rows; y++) {
        for (let x = 0; x < cols; x++) {
            if (taken[y][x]) continue;
            let w = 1;
            while (w < maxW && x + w < cols && !taken[y][x + w]) w++;
            let d = 1;
            while (d < maxD && y + d < rows && taken[y + d].slice(x, x + w).every((t) => !t)) d++;
            for (let yy = y; yy < y + d; yy++) for (let xx = x; xx < x + w; xx++) taken[yy][xx] = true;
            added.push({ x, y, w, d });
        }
    }
    return added;
}

function round(v) {
    return Math.round(v * 100) / 100;
}
