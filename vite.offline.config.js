// Build « fichier unique » : un seul HTML autonome, à ouvrir d'un double-clic.
//   npm run build:offline  →  livrables/SARA_2027_Billetterie_hors_ligne.html
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig({
  base: './',
  // toujours en démonstration locale, même si un serveur est configuré
  define: { 'import.meta.env.VITE_SUPABASE_URL': '""' },
  plugins: [viteSingleFile({ removeViteModuleLoader: true })],
  build: { outDir: 'livrables/hors-ligne', emptyOutDir: true, assetsInlineLimit: 100_000_000, cssCodeSplit: false, chunkSizeWarningLimit: 5000 },
});
