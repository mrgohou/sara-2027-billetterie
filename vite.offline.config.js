// Build « fichier unique » : un seul HTML autonome, à ouvrir d'un double-clic.
//   npm run build:offline  →  livrables/SARA_2027_Billetterie_hors_ligne.html
import fs from 'node:fs';
import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';
import { logoInPage } from './vite.config.js';

/** Films d'ouverture écrits dans la page : un fichier ouvert depuis le disque ne peut pas en lire d'autres. */
const filmsInPage = {
  name: 'sara-films',
  transformIndexHtml: {
    order: 'pre',
    handler: (html) => html.replace(/rel="preload" as="fetch" crossorigin (data-film [^>]*href=")\/(src\/intro\/\w+\.mp4)"/g, (_, start, file) => `rel="alternate" ${start}data:video/mp4;base64,${fs.readFileSync(file, 'base64')}"`),
  },
};

export default defineConfig({
  base: './',
  // toujours en démonstration locale, même si un serveur est configuré
  define: { 'import.meta.env.VITE_SUPABASE_URL': '""' },
  plugins: [logoInPage, filmsInPage, viteSingleFile({ removeViteModuleLoader: true })],
  build: { outDir: 'livrables/hors-ligne', emptyOutDir: true, assetsInlineLimit: 100_000_000, cssCodeSplit: false, chunkSizeWarningLimit: 5000 },
});
