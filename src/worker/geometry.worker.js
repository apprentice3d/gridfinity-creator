// The geometry worker: builds the scenes in the background, so the page stays responsive while Manifold computes.
// The page sends { id, kind, params }, the worker answers { id, scene } or { id, error }.
import Module from 'manifold-3d';
import wasmUrl from 'manifold-3d/manifold.wasm?url'; // Vite copies the .wasm file and gives us its URL
import { initKernel } from '../geometry/kernel.js';
import { baseplateScene, binScene, cutoutScene, layoutScene } from '../geometry/scenes.js';

const scenes = { bin: binScene, baseplate: baseplateScene, cutout: cutoutScene, layout: layoutScene };
const ready = Module({ locateFile: () => wasmUrl }).then(initKernel);

self.onmessage = async ({ data: { id, kind, params } }) => {
    try {
        await ready;
        const started = performance.now();
        const scene = scenes[kind](params);
        scene.info.ms = Math.round(performance.now() - started);
        // The meshes are copied, not transferred: the worker keeps them in its cache
        self.postMessage({ id, scene });
    } catch (error) {
        self.postMessage({ id, error: error?.message ?? String(error) });
    }
};
