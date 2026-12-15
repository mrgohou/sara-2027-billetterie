// Vérifie le serveur en ligne sur une base neuve, comme au premier démarrage chez l'hébergeur :
// mot de passe du superadmin exigé, pages de l'espace admin et de l'appli servies, appels du site, sécurité.
//   npm run test:en-ligne
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import EmbeddedPostgres from 'embedded-postgres';
import { build } from 'vite';
import { startOnline } from './serveur-en-ligne.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
let failed = 0;
const check = (label, ok, detail = '') => {
  if (!ok) failed++;
  console.log(`  ${ok ? 'ok  ' : 'RATÉ'} ${label}${!ok && detail ? ` (${detail})` : ''}`);
};

await build({ configFile: path.join(ROOT, 'vite.admin.config.js'), logLevel: 'warn' });
// comme chez Render, avec une adresse de serveur mal saisie : le site doit quand même appeler son propre serveur
process.env.RENDER = 'true';
process.env.VITE_SUPABASE_URL = 'https://mauvaise-adresse.example';
process.env.VITE_SUPABASE_KEY = 'sara-public';
await build({ root: ROOT, logLevel: 'warn' }); // site client (dist), servi aussi par ce serveur
const DB_PORT = 5507;
const PORT = 5508;
const cluster = new EmbeddedPostgres({ databaseDir: fs.mkdtempSync(path.join(os.tmpdir(), 'sara-en-ligne-')), port: DB_PORT, user: 'postgres', password: 'local', persistent: false, initdbFlags: ['--encoding=UTF8', '--locale=C'], onLog: () => {}, onError: () => {} });
await cluster.initialise();
await cluster.start();

const ADMIN = `http://localhost:${PORT}`;
const PASSWORD = 'Essai-en-ligne-2027';
const env = { DATABASE_URL: `postgres://postgres:local@localhost:${DB_PORT}/postgres`, ADMIN_URL: ADMIN, SITE_URL: `http://127.0.0.1:${PORT}`, PORT: String(PORT), HOST: 'localhost', MAILS: 'off' };

/** Requête brute : permet de choisir l'hôte demandé (le site et l'espace admin partagent le serveur). */
const ask = (url, { method = 'GET', headers = {}, body, host } = {}) =>
  new Promise((resolve, reject) => {
    const u = new URL(url, ADMIN);
    const req = http.request({ host: 'localhost', port: PORT, path: u.pathname + u.search, method, headers: { Host: host ?? `localhost:${PORT}`, ...headers } }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => (data += c));
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: data }));
    });
    req.on('error', reject);
    req.end(body);
  });
const api = (action, body = {}, cookie = '') =>
  ask(`/api/${action}`, { method: 'POST', headers: { Origin: ADMIN, 'Content-Type': 'application/json', Cookie: cookie }, body: JSON.stringify(body) });

let s;
try {
  console.log('Premier démarrage');
  const refused = await startOnline(env).then(
    (x) => (x.stop(), null),
    (e) => e.message,
  );
  check('sans SUPERADMIN_PASSWORD : refus de démarrer', /SUPERADMIN_PASSWORD/.test(refused ?? ''), refused);
  s = await startOnline({ ...env, SUPERADMIN_PASSWORD: PASSWORD });
  check('base créée et mise à jour', (await s.db.query('select count(*)::int n from public.local_migrations')).rows[0].n === fs.readdirSync(path.join(ROOT, 'supabase/migrations')).length);
  check('santé', (await ask('/sante')).text === 'ok');

  console.log('Pages');
  const home = await ask('/admin/');
  check('espace admin servi sur /admin/', home.status === 200 && /Espace admin/.test(home.text) && home.headers['x-frame-options'] === 'DENY');
  check('/admin mène à /admin/', [301, 302, 308].includes((await ask('/admin')).status));
  if (fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    for (const p of ['/', '/visiteurs', '/visiteurs/', '/exposants', '/exposants/']) {
      const r = await ask(p);
      check(`${p} : accueil du site`, r.status === 200 && /id="route"/.test(r.text) && !/Espace admin/.test(r.text), r.status);
    }
    const team = await ask('/exposants/equipe?t=abc');
    check('/exposants/equipe : formulaire d’équipe', team.status === 200 && /Mon équipe/.test(team.text));
    check('/paiement.html : lien de paiement', (await ask('/paiement.html')).status === 200);
    const js = fs.readdirSync(path.join(ROOT, 'dist/assets')).filter((f) => f.endsWith('.js')).map((f) => [f, fs.readFileSync(path.join(ROOT, 'dist/assets', f), 'utf8')]);
    const wrong = js.filter(([, code]) => code.includes('mauvaise-adresse')).map(([f]) => f);
    check('le site appelle le serveur qui l’affiche, même si VITE_SUPABASE_URL est fausse', !wrong.length && js.some(([, code]) => code.includes('location.origin')), wrong.join(', '));
    const siteAsset = (await ask('/visiteurs')).text.match(/\/assets\/[^"]+\.js/)?.[0];
    check('fichiers du site trouvés', siteAsset && (await ask(siteAsset)).status === 200);
  }
  for (const app of ['controle-entree', 'controle-espaces']) {
    const ctl = await ask(`/${app}.html`);
    check(`${app} servie`, ctl.status === 200 && ctl.text.includes(`${app}.webmanifest`) && /camera=\(self\)/.test(ctl.headers['permissions-policy']));
    check(`manifeste de ${app}`, (await ask(`/${app}.webmanifest`)).headers['content-type'] === 'application/manifest+json');
  }
  {
    const al = await ask('/.well-known/assetlinks.json');
    const links = al.status === 200 ? JSON.parse(al.text) : [];
    check('applis Android : lien avec le site (assetlinks.json)', /application\/json/.test(al.headers['content-type']) && ['ci.sara2027.controle.entree', 'ci.sara2027.controle.espaces'].every((p) => links.some((l) => l.target.package_name === p && l.target.sha256_cert_fingerprints.length === 1)), `${al.status} ${al.headers['content-type']}`);
  }
  check('ancienne adresse de l’appli : renvoi vers l’Entrée principale', /controle-entree\.html/.test((await ask('/controle.html')).text));
  check('service worker toujours relu', (await ask('/controle-sw.js')).headers['cache-control'] === 'no-cache');
  const asset = home.text.match(/\/assets\/[^"]+\.js/)?.[0];
  check('fichiers à empreinte gardés en cache', asset && /immutable/.test((await ask(asset)).headers['cache-control']));
  check('aucun fichier hors du dossier', (await ask('/..%2f..%2fpackage.json')).status === 404 && (await ask('/../scripts/admin-api.mjs')).status === 404);
  if (fs.existsSync(path.join(ROOT, 'dist/index.html'))) {
    const site = await ask('/', { host: `127.0.0.1:${PORT}` });
    check('site client servi sur son propre nom', site.status === 200 && !/Espace admin/.test(site.text));
    check('pas d’espace admin sur le nom du site', (await api('state').then(() => ask('/api/state', { method: 'POST', host: `127.0.0.1:${PORT}`, headers: { Origin: ADMIN } }))).status !== 200);
  }

  console.log('Espace admin');
  check('mot de passe de cet ordinateur refusé en ligne', (await api('login', { id: 'adminsara', password: 'sara2027' })).status === 403);
  const login = await api('login', { id: 'adminsara', password: PASSWORD });
  const cookie = login.headers['set-cookie']?.[0]?.split(';')[0] ?? '';
  check('connexion avec le mot de passe donné', login.status === 200 && cookie.startsWith('sara-admin='));
  check('données de l’espace admin', (await api('data', {}, cookie)).status === 200);
  check('autre origine refusée', (await ask('/api/state', { method: 'POST', headers: { Origin: 'https://pirate.example' } })).status === 403);
  const link = JSON.parse((await api('appLink', {}, cookie)).text);
  check('liens des applis = adresse en ligne', link.entree.url === `${ADMIN}/controle-entree.html` && link.espaces.url === `${ADMIN}/controle-espaces.html`);

  console.log('Site client');
  const avail = await ask('/rest/v1/rpc/availability', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ p_session: null }) });
  check('disponibilités', avail.status === 200 && JSON.parse(avail.text).sold?.length === 0, avail.text);
  const cat = JSON.parse((await ask('/rest/v1/rpc/catalog', { method: 'POST', body: '{}' })).text);
  check('catalogue et emplacements chargés', Object.keys(cat.rates ?? cat).length > 0, JSON.stringify(cat).slice(0, 120));
  check('fonction interne refusée', (await ask('/rest/v1/rpc/issue_tickets', { method: 'POST', body: JSON.stringify({ p_order: '00000000-0000-0000-0000-000000000000' }) })).status === 400);
  check('table illisible pour le site', (await ask('/rest/v1/rpc/stands', { method: 'POST', body: '{}' })).status === 400);

  console.log('Redémarrage');
  await s.stop();
  s = await startOnline({ ...env, SUPERADMIN_PASSWORD: 'un-autre-mot-de-passe' });
  check('mot de passe du superadmin inchangé au redémarrage', (await api('login', { id: 'adminsara', password: PASSWORD })).status === 200);
} catch (e) {
  failed++;
  console.error(e);
} finally {
  await s?.stop().catch(() => {});
  await cluster.stop();
}
console.log(failed ? `\n${failed} vérification(s) en échec` : '\nTout est bon');
process.exit(failed ? 1 : 0);
