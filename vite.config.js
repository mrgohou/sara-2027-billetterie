import { defineConfig } from 'vite';

/** En développement, /exposants/equipe sert le formulaire d'équipe (comme le serveur en ligne). */
const teamPage = {
  name: 'sara-equipe',
  configureServer(server) {
    server.middlewares.use((req, _res, next) => {
      if (/^\/exposants\/equipe\/?(\?|$)/.test(req.url)) req.url = req.url.replace(/^\/exposants\/equipe\/?/, '/equipe.html');
      next();
    });
  },
};

// pages : le salon en 3D, le lien de paiement et le formulaire d'équipe des exposants
export default defineConfig({
  plugins: [teamPage],
  build: { chunkSizeWarningLimit: 1500, rollupOptions: { input: { main: 'index.html', paiement: 'paiement.html', equipe: 'equipe.html' } } },
});
