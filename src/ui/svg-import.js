// Import the outline of an object from an SVG file (drawn in Inkscape, traced from a photo, exported from CAD).
//
// Paths are read here (svg-path.js): every curve and arc flattened, one contour per subpath. (Asking the browser for
// points along a long path costs a walk from its start for each point: a detailed drawing froze the page.) The
// simple shapes, rectangles, circles, polygons..., are sampled along their outline with getPointAtLength().
//
// The result is normalised (a 1 x 1 box centred on 0, y up) with the real size in mm, as the cutout bin expects.

import { flattenPath } from './svg-path.js';

const UNITS = { mm: 1, cm: 10, in: 25.4, pt: 25.4 / 72, pc: 25.4 / 6, px: 25.4 / 96, '': 25.4 / 96 };

export async function importSvg(file) {
    const text = await file.text();
    const doc = new DOMParser().parseFromString(text, 'image/svg+xml');
    const source = doc.documentElement;
    if (source.nodeName !== 'svg') throw new Error('This file is not an SVG drawing');

    // The browser only measures elements that are in the page: add the drawing, invisibly
    const svg = document.importNode(source, true);
    Object.assign(svg.style, { position: 'absolute', left: '-10000px', top: '0', visibility: 'hidden' });
    document.body.append(svg);
    try {
        const mmPerUnit = unitSize(svg);
        const root = svg.getCTM() ?? new DOMMatrix();
        const contours = [];
        for (const el of svg.querySelectorAll('path, polygon, polyline, rect, circle, ellipse')) {
            if (typeof el.getTotalLength !== 'function') continue;
            const length = el.getTotalLength();
            if (!(length > 0)) continue;
            const matrix = root.inverse().multiply(el.getCTM() ?? new DOMMatrix());
            const toMm = ([x, y]) => {
                const q = new DOMPoint(x, y).matrixTransform(matrix);
                return [q.x * mmPerUnit, -q.y * mmPerUnit]; // SVG's y goes down, ours goes up
            };
            if (el.localName === 'path') {
                // Read here: within 0.05 mm of the drawing (no finer than it needs), one contour per subpath
                const mmPerLocal = mmPerUnit * Math.sqrt(Math.abs(matrix.a * matrix.d - matrix.b * matrix.c)) || mmPerUnit;
                const box = el.getBBox();
                const tolerance = Math.max(0.05 / mmPerLocal, Math.max(box.width, box.height) / 2000, 1e-6);
                for (const ring of flattenPath(el.getAttribute('d') ?? '', tolerance)) {
                    if (ring.length > 2) contours.push(ring.map(toMm));
                }
                continue;
            }
            const count = Math.min(1500, Math.max(48, Math.round(length / 0.5)));
            const step = length / count;
            let contour = [];
            let previous = null;
            for (let i = 0; i <= count; i++) {
                const p = el.getPointAtLength(i * step);
                if (previous && Math.hypot(p.x - previous.x, p.y - previous.y) > step * 3) {
                    if (contour.length > 2) contours.push(contour);
                    contour = [];
                }
                contour.push(toMm([p.x, p.y]));
                previous = p;
            }
            if (contour.length > 2) contours.push(contour);
        }
        if (!contours.length) throw new Error('No outline found in this SVG: it needs paths or shapes');
        return normalise(contours);
    } finally {
        svg.remove();
    }
}

// How many mm one user unit of the drawing is: from its width (e.g. "120mm") and its viewBox
function unitSize(svg) {
    const width = svg.getAttribute('width');
    const viewBox = svg.viewBox?.baseVal;
    const match = width?.match(/^\s*([\d.]+)\s*(mm|cm|in|pt|pc|px)?\s*$/);
    if (match && viewBox && viewBox.width > 0) {
        return (parseFloat(match[1]) * UNITS[match[2] ?? '']) / viewBox.width;
    }
    return UNITS.px; // no physical size: 96 user units per inch, like browsers
}

function normalise(contours) {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const c of contours) for (const [x, y] of c) {
        minX = Math.min(minX, x); maxX = Math.max(maxX, x);
        minY = Math.min(minY, y); maxY = Math.max(maxY, y);
    }
    const width = maxX - minX;
    const depth = maxY - minY;
    const cx = (minX + maxX) / 2;
    const cy = (minY + maxY) / 2;
    return {
        width: Math.round(width * 10) / 10,
        depth: Math.round(depth * 10) / 10,
        contours: contours.map((c) => c.map(([x, y]) => [round4((x - cx) / width), round4((y - cy) / depth)])),
    };
}

const round4 = (v) => Math.round(v * 10000) / 10000;
