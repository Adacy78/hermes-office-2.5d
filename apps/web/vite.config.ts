import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

// Les assets (cartes, décodeurs Draco) vivent dans /assets à la racine du dépôt.
export default defineConfig({
  plugins: [react()],
  // Le module WASM de Recast/Detour (navmesh) doit être servi tel quel, sans pré-bundling.
  optimizeDeps: { exclude: ['@recast-navigation/wasm'] },
  publicDir: fileURLToPath(new URL('../../assets', import.meta.url)),
  server: {
    host: '127.0.0.1',
    port: 5173,
    proxy: {
      // Le Bridge local (127.0.0.1:8650) est joint via /bridge pour éviter tout souci de CORS.
      '/bridge': {
        target: 'http://127.0.0.1:8650',
        ws: true,
        rewrite: (p) => p.replace(/^\/bridge/, ''),
      },
    },
  },
});
