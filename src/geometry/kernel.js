// The geometry kernel: a thin layer over Manifold (https://github.com/elalish/manifold), a fast and robust CSG
// library compiled to WebAssembly. Manifold guarantees that every result is a closed, watertight solid, which is
// exactly what a slicer wants.
//
// Manifold's objects live in WebAssembly memory, which JavaScript's garbage collector can't see: each one must be
// freed with .delete(). Instead of calling it by hand after every operation, `build()` records every object created
// while a generator runs, and frees them all when it ends.
//
// The module that loads the WebAssembly file is different in the browser (Vite gives the .wasm a URL) and in Node
// (the tests), so it's passed to `initKernel()` by the caller.

let wasm = null;
let tracked = null; // the objects created by the current build() (a Set: a wrapped function may call another), or null outside a build

/** Give the kernel a loaded Manifold module (the result of `await Module()` from 'manifold-3d'). */
export function initKernel(module) {
    if (wasm) return;
    wasm = module;
    wasm.setup();
    trackAllocations(wasm.Manifold, ['cube', 'cylinder', 'sphere', 'extrude', 'union', 'difference', 'intersection', 'hull', 'compose', 'ofMesh'],
        ['add', 'subtract', 'intersect', 'translate', 'rotate', 'scale', 'mirror', 'transform', 'warp', 'hull', 'decompose', 'simplify', 'trimByPlane']);
    trackAllocations(wasm.CrossSection, ['square', 'circle', 'union', 'difference', 'intersection', 'hull', 'compose', 'ofPolygons'],
        ['add', 'subtract', 'intersect', 'translate', 'rotate', 'scale', 'mirror', 'offset', 'simplify', 'hull', 'extrude', 'decompose']);
}

export function kernel() {
    if (!wasm) throw new Error('The geometry kernel is not initialised: call initKernel() first');
    return wasm;
}

/**
 * Run a generator and free every Manifold object it created. `fn` must return plain data (e.g. meshes from
 * toMesh()), not Manifold objects, since those are deleted when it returns.
 */
export function build(fn) {
    const previous = tracked;
    tracked = new Set();
    try {
        return fn(kernel());
    } finally {
        for (const object of tracked) object.delete();
        tracked = previous;
    }
}

// Wrap the constructor, the static functions and the methods that return new objects, so that build() knows them.
function trackAllocations(Class, statics, methods) {
    const remember = (result) => {
        if (tracked) {
            if (Array.isArray(result)) result.forEach((r) => tracked.add(r));
            else if (result && typeof result.delete === 'function') tracked.add(result);
        }
        return result;
    };
    for (const name of statics) {
        const original = Class[name];
        if (typeof original !== 'function') continue;
        Class[name] = function (...args) { return remember(original.apply(this, args)); };
    }
    for (const name of methods) {
        const original = Class.prototype[name];
        if (typeof original !== 'function') continue;
        Class.prototype[name] = function (...args) { return remember(original.apply(this, args)); };
    }
}

/** Remember an object created with `new` (constructors can't be wrapped like functions). */
export function keep(object) {
    if (tracked) tracked.add(object);
    return object;
}

/** Convert a Manifold solid to a plain, transferable mesh: positions (x, y, z per vertex) and triangle indices. */
export function toMesh(solid) {
    const mesh = solid.getMesh();
    const count = mesh.vertProperties.length / mesh.numProp;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
        positions[i * 3] = mesh.vertProperties[i * mesh.numProp];
        positions[i * 3 + 1] = mesh.vertProperties[i * mesh.numProp + 1];
        positions[i * 3 + 2] = mesh.vertProperties[i * mesh.numProp + 2];
    }
    const box = solid.boundingBox();
    return {
        positions,
        indices: new Uint32Array(mesh.triVerts),
        volume: solid.volume(),
        genus: solid.genus(), // the number of holes through the solid: 0 for a bin, one per socket for an open baseplate
        bounds: { min: [...box.min], max: [...box.max] },
        triangles: mesh.triVerts.length / 3,
    };
}
