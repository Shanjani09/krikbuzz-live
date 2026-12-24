import { defineConfig } from 'vite';
import { resolve } from 'node:path';
export default defineConfig({
    root: 'client',
    publicDir: 'static',
    build: { outDir: resolve('public'), emptyOutDir: true }
});
