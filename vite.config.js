import { defineConfig } from 'vite';

export default defineConfig({
    // Relative paths in the build, so dist/ works from any folder of a web server (or GitHub Pages)
    base: './',
    // Manifold's loader finds its .wasm file itself: don't let Vite pre-bundle it
    optimizeDeps: { exclude: ['manifold-3d'] },
    worker: { format: 'es' },
    server: { port: 5173, open: false },
});
