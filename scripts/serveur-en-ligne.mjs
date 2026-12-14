// Serveur en ligne du SARA 2027 : un seul programme Node, derrière le HTTPS de l'hébergeur.
// Il sert l'espace admin et l'appli de contrôle (dist-admin), les appels du site client et de CinetPay,
// et envoie les mails. La base est le PostgreSQL d'un projet Supabase (ou tout PostgreSQL 15+).
// Le site client (dist) est servi sur la même adresse, ou sur son propre nom de domaine (SITE_URL).
//
// Réglages (variables d'environnement, jamais dans le code) :
//   DATABASE_URL         adresse de la base, avec son mot de passe
//   ADMIN_URL            adresse publique de ce serveur, en https : espace admin sur /admin/, applis de contrôle
//                        à la racine (/controle.html…), et site client sur / , /visiteurs et /exposants
//   SITE_URL             adresse publique du site client (la même que ADMIN_URL tant qu'il n'a pas son nom de domaine)
//   SUPERADMIN_PASSWORD  mot de passe du superadmin, lu une seule fois : à la création de la base
//   CINETPAY_API_KEY, CINETPAY_API_PASSWORD   paiement en ligne (sans eux : paiement simulé, à éviter en ligne)
//   PORT                 port d'écoute donné par l'hébergeur (10000 par défaut)
//   DATABASE_SSL=off     base sans chiffrement (seulement une base sur la même machine)
//   MAILS=off            ne pas envoyer de mails (essais)
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import pg from 'pg';
import { migrate, startCore } from './serveur-coeur.mjs';
import { cinetpayFromEnv } from './cinetpay-env.mjs';

const ROOT = path.resolve(import.meta.dirname, '..');
const TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.webmanifest': 'application/manifest+json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2',
  '.woff': 'font/woff',
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.hdr': 'application/octet-stream',
  '.mp4': 'video/mp4',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain; charset=utf-8',
};

/**
 * Fichiers d'un dossier construit par Vite. Rien en dehors du dossier ; index.html pour « / ».
 * `as` : chemin du fichier à servir à la place de celui de l'adresse (pages des deux sites).
 */
function staticFiles(dir, extra = {}) {
  const root = path.resolve(dir);
  return async (req, res, as) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    let rel = as;
    try {
      rel ??= decodeURIComponent(new URL(req.url, 'http://x').pathname);
    } catch {
      return false;
    }
    if (rel.endsWith('/')) rel += 'index.html';
    const file = path.resolve(root, `.${rel}`);
    if (!file.startsWith(root + path.sep)) return false;
    const stat = await fs.promises.stat(file).catch(() => null);
    if (!stat?.isFile()) return false;
    const ext = path.extname(file).toLowerCase();
    res.writeHead(200, {
      'Content-Type': TYPES[ext] ?? 'application/octet-stream',
      'Content-Length': stat.size,
      // fichiers à empreinte (assets/) : gardés un an ; pages et service worker : toujours relus
      'Cache-Control': rel.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache',
      ...extra,
    });
    if (req.method === 'HEAD') return res.end(), true;
    fs.createReadStream(file).pipe(res);
    return true;
  };
}

export async function startOnline(env = process.env) {
  const need = (name) => {
    if (!env[name]) throw new Error(`Réglage manquant : ${name}`);
    return env[name];
  };
  const adminUrl = need('ADMIN_URL').replace(/\/$/, '');
  const siteUrl = need('SITE_URL').replace(/\/$/, '');
  const dbUrl = need('DATABASE_URL');
  const local = /@(localhost|127\.0\.0\.1)[:/]/.test(dbUrl);
  // Supabase exige le chiffrement ; son certificat n'est pas signé par une autorité connue de Node
  const ssl = env.DATABASE_SSL === 'off' || local ? false : env.DATABASE_CA ? { ca: env.DATABASE_CA } : { rejectUnauthorized: false };
  // le « Session pooler » gratuit de Supabase accepte 15 connexions
  const db = new pg.Pool({ connectionString: dbUrl, ssl, max: Number(env.DATABASE_POOL ?? 10) });
  db.on('error', (e) => console.error('Base :', e.message));

  // premier démarrage : le superadmin n'existe pas encore, son mot de passe doit être donné
  const hasSuper = await db.query(`select exists (select 1 from accounts where role = 'super') ok`).then((r) => r.rows[0].ok, () => false);
  const superPassword = env.SUPERADMIN_PASSWORD;
  if (!hasSuper && !(superPassword?.length >= 12)) throw new Error('Premier démarrage : donnez SUPERADMIN_PASSWORD (au moins 12 caractères).');
  const applied = await migrate(db, { superPassword });
  if (applied.length) console.log(`Base mise à jour : ${applied.length} migration(s)`);

  const cinetpay = cinetpayFromEnv(env);
  if (!cinetpay.apiKey) console.warn('Attention : aucune clé CinetPay, le paiement en ligne est simulé.');
  const core = startCore({ db, adminUrl, siteUrl, publicUrl: adminUrl, cinetpay, mail: env.MAILS !== 'off' });

  const secure = adminUrl.startsWith('https:');
  const common = {
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'same-origin',
    ...(secure ? { 'Strict-Transport-Security': 'max-age=31536000' } : {}),
  };
  // espace admin : jamais dans un cadre, caméra pour l'appli de contrôle seulement
  const adminFiles = staticFiles(path.join(ROOT, 'dist-admin'), { ...common, 'X-Frame-Options': 'DENY', 'Permissions-Policy': 'camera=(self), microphone=(), geolocation=()' });
  const siteDir = path.join(ROOT, 'dist');
  const siteFiles = fs.existsSync(siteDir) ? staticFiles(siteDir, { ...common, 'Permissions-Policy': 'camera=(), microphone=(), geolocation=()' }) : null;
  const adminHost = new URL(adminUrl).host;
  const siteHost = new URL(siteUrl).host;

  const server = http.createServer(async (req, res) => {
    try {
      if (req.url === '/sante') {
        const ok = await db.query('select 1').then(() => true, () => false);
        return res.writeHead(ok ? 200 : 503, { 'Content-Type': 'text/plain', 'Cache-Control': 'no-store' }).end(ok ? 'ok' : 'base injoignable');
      }
      if (await core.handle(req, res)) return;
      const host = req.headers.host;
      const pathname = new URL(req.url, 'http://x').pathname;
      // pages du site : accueil, /visiteurs, /exposants et le formulaire d'équipe (même page, parcours choisi par l'adresse)
      const page = pathname === '/' || /^\/(visiteurs|exposants)(\/.*)?$/.test(pathname)
        ? /^\/exposants\/equipe\/?$/.test(pathname) ? '/equipe.html' : '/index.html'
        : null;
      if (host === siteHost && siteHost !== adminHost) {
        if (siteFiles && (await siteFiles(req, res, page ?? undefined))) return;
      } else {
        if (req.url.startsWith('/api')) return core.adminApi(req, res, () => res.writeHead(404).end());
        // espace admin sur /admin/ ; les applis de contrôle restent à la racine (déjà installées sur les téléphones)
        if (pathname === '/admin') return res.writeHead(301, { Location: '/admin/', ...common }).end();
        if (pathname === '/admin/' && (await adminFiles(req, res, '/index.html'))) return;
        if (page && siteFiles && (await siteFiles(req, res, page))) return;
        if (pathname !== '/' && pathname !== '/index.html' && (await adminFiles(req, res))) return;
        // fichiers du site (paiement.html, assets/, modèles 3D…), cherchés après ceux de l'espace admin
        if (siteFiles && (await siteFiles(req, res))) return;
      }
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8', ...common }).end('Page introuvable');
    } catch (e) {
      console.error('Serveur :', e.message);
      if (!res.headersSent) res.writeHead(500).end();
    }
  });
  const port = Number(env.PORT ?? 10000);
  await new Promise((resolve, reject) => server.once('error', reject).listen(port, env.HOST ?? '0.0.0.0', resolve));
  return {
    port,
    core,
    db,
    async stop() {
      server.closeAllConnections();
      server.close();
      await core.stop();
      await db.end();
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const s = await startOnline();
    console.log(`SARA 2027 en ligne sur le port ${s.port}`);
    const quit = async () => {
      await s.stop().catch(() => {});
      process.exit(0);
    };
    process.on('SIGTERM', quit);
    process.on('SIGINT', quit);
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
}
