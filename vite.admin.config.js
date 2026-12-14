import path from 'node:path';
import { defineConfig } from 'vite';

// espace admin et appli de contrôle, pour le serveur en ligne : npm run build:admin → dist-admin/
const admin = path.resolve(import.meta.dirname, 'admin');
export default defineConfig({
  root: admin,
  publicDir: path.join(admin, 'public'),
  build: {
    outDir: path.resolve(import.meta.dirname, 'dist-admin'),
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
    rollupOptions: {
      input: {
        index: path.join(admin, 'index.html'),
        controle: path.join(admin, 'controle.html'),
        'controle-entree': path.join(admin, 'controle-entree.html'),
        'controle-espaces': path.join(admin, 'controle-espaces.html'),
      },
    },
  },
});
