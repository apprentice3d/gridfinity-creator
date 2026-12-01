// Scenes: what each page of the app shows and exports. A scene is a list of parts, each a mesh with one or more
// placements ("instances"), plus a few numbers for the status bar:
//
//   { parts: [{ key, name, role, mesh, instances: [[x, y, z]], ids: [...] }], info: { ... } }
//
// The layout editor rebuilds its scene on every change, so meshes are cached by their parameters: moving a bin
// rebuilds nothing, and changing one bin rebuilds only that bin.

import { SPEC } from './spec.js';
import { BIN_DEFAULTS, binDimensions, buildBin } from './bin.js';
import { BASEPLATE_DEFAULTS, baseplateHeight, buildBaseplate } from './baseplate.js';
import { CUTOUT_DEFAULTS, buildCutout } from './cutout.js';
import { planBaseplate } from './planning.js';

const cache = new Map();
let serial = 0; // for parts that aren't cached: every build gets a new key, so the viewer knows it's new
const CACHE_SIZE = 80;

function cached(key, make) {
    if (cache.has(key)) {
        const value = cache.get(key);
        cache.delete(key); // move to the end: the oldest entries are dropped first
        cache.set(key, value);
        return value;
    }
    const value = make();
    cache.set(key, value);
    if (cache.size > CACHE_SIZE) cache.delete(cache.keys().next().value);
    return value;
}

/** The parameters of a bin that change its shape (not its position), in a fixed order: the cache key. */
function binKey(p) {
    return 'bin:' + JSON.stringify(Object.keys(BIN_DEFAULTS).map((k) => p[k]));
}

export function binName(p) {
    const parts = [`Bin ${p.cellsX}x${p.cellsY}x${p.heightUnits}`];
    if (p.compartmentsX * p.compartmentsY > 1) parts.push(`${p.compartmentsX}x${p.compartmentsY} compartments`);
    return parts.join(' ');
}

export function binScene(params) {
    const p = { ...BIN_DEFAULTS, ...params };
    const mesh = cached(binKey(p), () => buildBin(p));
    const dim = binDimensions(p);
    return {
        parts: [{ key: binKey(p), name: binName(p), role: 'bin', mesh, instances: [[0, 0, 0]] }],
        info: { width: dim.width, depth: dim.depth, height: dim.height, volume: mesh.volume, triangles: mesh.triangles },
    };
}

export function baseplateScene(params, gap = 3) {
    const p = { ...BASEPLATE_DEFAULTS, ...params };
    const key = 'baseplate:' + JSON.stringify(Object.keys(BASEPLATE_DEFAULTS).map((k) => p[k]));
    const { plan, pieces, height } = cached(key, () => buildBaseplate(p));
    const split = pieces.length > 1;
    const parts = pieces.map(({ piece, mesh }, i) => ({
        key: `${key}#${i}`,
        name: split ? `Baseplate ${piece.cellsX}x${piece.cellsY} (piece ${piece.index[0] + 1}-${piece.index[1] + 1})` : `Baseplate ${piece.cellsX}x${piece.cellsY}`,
        role: 'baseplate',
        mesh,
        // Split pieces are drawn a few millimetres apart, so you see the cuts
        instances: [[piece.centre[0] + piece.index[0] * gap, piece.centre[1] + piece.index[1] * gap, 0]],
    }));
    return {
        parts,
        plan,
        info: {
            width: plan.width, depth: plan.depth, height,
            cellsX: plan.cellsX, cellsY: plan.cellsY, pieces: pieces.length,
            volume: pieces.reduce((s, x) => s + x.mesh.volume, 0),
            triangles: pieces.reduce((s, x) => s + x.mesh.triangles, 0),
            padding: plan.padding,
        },
    };
}

export function cutoutScene(params) {
    const p = { ...CUTOUT_DEFAULTS, ...params };
    const mesh = buildCutout(p); // not cached: every drag of a shape is a new shape
    const dim = binDimensions({ ...BIN_DEFAULTS, ...p });
    return {
        parts: [{ key: `cutout:${++serial}`, name: `Cutout bin ${p.cellsX}x${p.cellsY}x${p.heightUnits}`, role: 'cutout', mesh, instances: [[0, 0, 0]] }],
        info: { width: dim.width, depth: dim.depth, height: dim.height, volume: mesh.volume, triangles: mesh.triangles },
    };
}

/**
 * The layout editor: a baseplate and bins placed on its cells. `layout.baseplate` has the baseplate's parameters,
 * and `layout.bins` is a list of { id, x, y, w, d, ...bin parameters }, where x, y, w, d are in cells (x to the right,
 * y to the back, from the front-left cell).
 */
export function layoutScene(layout) {
    const plate = baseplateScene(layout.baseplate, 0);
    const { cellsX, cellsY } = plate.plan;
    const z = baseplateHeight(layout.baseplate) - SPEC.socket.height; // the bins' feet rest on the floor of the sockets

    // Group the bins by shape: identical bins share one mesh, placed several times
    const groups = new Map();
    for (const bin of layout.bins) {
        const p = { ...BIN_DEFAULTS, ...bin, cellsX: bin.w, cellsY: bin.d };
        const key = binKey(p);
        if (!groups.has(key)) groups.set(key, { key, name: binName(p), role: 'bin', mesh: cached(key, () => buildBin(p)), instances: [], ids: [] });
        const group = groups.get(key);
        group.instances.push([
            (bin.x + bin.w / 2 - cellsX / 2) * SPEC.pitch,
            (bin.y + bin.d / 2 - cellsY / 2) * SPEC.pitch,
            z,
        ]);
        group.ids.push(bin.id);
    }
    const bins = [...groups.values()];
    const all = [...plate.parts, ...bins];
    return {
        parts: all,
        plan: plate.plan,
        info: {
            ...plate.info,
            bins: layout.bins.length,
            binTypes: bins.length,
            volume: all.reduce((s, part) => s + part.mesh.volume * part.instances.length, 0),
            triangles: all.reduce((s, part) => s + part.mesh.triangles * part.instances.length, 0),
        },
    };
}

export function clearCache() {
    cache.clear();
}
