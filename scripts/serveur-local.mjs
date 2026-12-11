// Serveur de réservation sur cet ordinateur : un vrai PostgreSQL 17 et la même adresse d'appel que Supabase
// (POST /rest/v1/rpc/<fonction>).
//   npm run serveur   → site client (5176), espace admin (5178) et réservations, conservées d'un démarrage à l'autre
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import EmbeddedPostgres from 'embedded-postgres';
import pg from 'pg';
import { SUPERADMIN, hash } from './admin-api.mjs';
import { migrate, startCore } from './serveur-coeur.mjs';
import { cinetpayFromEnv } from './cinetpay-env.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');

export { cinetpayFromEnv };

/**
 * `dataDir` : dossier où garder les données. Sans lui (tests), elles sont effacées à l'arrêt.
 * `cinetpay` : réglages CinetPay ; `publicUrl` : adresse de ce serveur vue d'Internet, pour les notifications.
 */
export async function startLocal({ port = 5177, dbPort = 5477, dataDir, adminUrl = 'http://localhost:5178', siteUrl = 'http://localhost:5176', cinetpay = {}, publicUrl } = {}) {
  const cluster = new EmbeddedPostgres({
    databaseDir: dataDir ?? fs.mkdtempSync(path.join(os.tmpdir(), 'sara-db-')),
    port: dbPort,
    user: 'postgres',
    password: 'local',
    persistent: !!dataDir,
    initdbFlags: ['--encoding=UTF8', '--locale=C'],
    onLog: () => {},
    onError: () => {},
  });
  const conn = { host: 'localhost', port: dbPort, user: 'postgres', password: 'local', database: 'postgres' };
  const admin = new pg.Pool({ ...conn, max: 20 });
  admin.on('error', () => {}); // base arrêtée : la prochaine demande se reconnecte ou échoue proprement
  // une fenêtre fermée brutalement peut laisser la base allumée : on la reprend
  const running = dataDir && (await admin.query('select 1').then(() => true, () => false));
  if (!running) {
    if (!dataDir || !fs.existsSync(path.join(dataDir, 'PG_VERSION'))) await cluster.initialise();
    await cluster.start();
  }
  await migrate(admin);
  // accès anonyme direct, pour vérifier dans les tests que le site ne voit aucune table
  const anon = new pg.Pool({ ...conn, max: 4, options: '-c role=anon' });
  anon.on('error', () => {});
  const core = startCore({ db: admin, adminUrl, siteUrl, publicUrl: publicUrl ?? `http://localhost:${port}`, cinetpay });
  const server = http.createServer(async (req, res) => {
    if (!(await core.handle(req, res))) res.writeHead(404).end();
  });
  // cet ordinateur seulement, pas le réseau local
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, 'localhost', resolve));
  return {
    url: `http://localhost:${port}`,
    ...core,
    admin,
    anon,
    async stop() {
      server.closeAllConnections();
      server.close();
      await core.stop();
      await anon.end();
      await admin.end();
      await cluster.stop();
    },
  };
}

/** Pages de l'espace admin, servies avec leur API. `port` doit être celui de `adminUrl`. */
export async function startAdmin(local, { port = 5178, open = false } = {}) {
  const { createServer } = await import('vite');
  const space = await createServer({
    configFile: false,
    logLevel: 'warn',
    root: path.join(ROOT, 'admin'),
    cacheDir: path.join(ROOT, 'node_modules/.vite-admin'),
    server: { port, strictPort: true, open, cors: false, fs: { allow: [ROOT] } },
    plugins: [{ name: 'admin-api', configureServer: (s) => void s.middlewares.use(local.adminApi) }],
  });
  return space.listen();
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const dataDir = path.join(process.env.LOCALAPPDATA ?? os.homedir(), 'SARA_Billetterie');
  // clés CinetPay de cet ordinateur, hors du code
  if (fs.existsSync(path.join(ROOT, '.env.local'))) process.loadEnvFile(path.join(ROOT, '.env.local'));
  await import('./seed.mjs');
  const local = await startLocal({ dataDir, cinetpay: cinetpayFromEnv(), publicUrl: process.env.CINETPAY_PUBLIC_URL });
  // accès perdu : le superadmin retrouve son mot de passe de départ
  if (process.argv.includes('--nouveau-mot-de-passe')) await local.admin.query(`update accounts set password = $1, active = true where role = 'super'`, [hash(SUPERADMIN.password)]);
  const { createServer } = await import('vite');
  const open = !process.argv.includes('--no-open');
  await startAdmin(local, { open });
  const site = await createServer({ root: ROOT, server: { port: 5176, strictPort: true, open } });
  // déjà ouvert par « npm run dev » : c'est le même site, relié au même serveur
  await site.listen().catch(() => site.close());
  console.log(`
Site client : http://localhost:5176
Espace admin : http://localhost:5178   (Ctrl+C pour arrêter)
Réservations conservées dans ${dataDir}
Paiement en ligne : ${!process.env.CINETPAY_API_KEY ? 'simulé (aucune clé CinetPay dans .env.local)' : process.env.CINETPAY_API_KEY.startsWith('sk_live_') ? 'CinetPay, production' : 'CinetPay, bac à sable'}`);
}
