// Load Manifold's WebAssembly in Node (in the browser, the worker does it with Vite's URL of the .wasm file)
import Module from 'manifold-3d';
import { initKernel } from '../src/geometry/kernel.js';

initKernel(await Module());
