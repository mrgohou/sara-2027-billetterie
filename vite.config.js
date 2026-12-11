import { defineConfig } from 'vite';

// deux pages : le salon en 3D et le lien de paiement des exposants
export default defineConfig({
  build: { chunkSizeWarningLimit: 1500, rollupOptions: { input: { main: 'index.html', paiement: 'paiement.html' } } },
});
