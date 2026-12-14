// Cœur du serveur de réservation, le même sur cet ordinateur et en ligne : base mise à jour, fonctions appelées
// par le site (POST /rest/v1/rpc/<fonction>, comme Supabase), paiement CinetPay, mails, espace admin.
// Il ne dépend que d'une base PostgreSQL : intégrée ici (serveur-local.mjs), Supabase en ligne (serveur-en-ligne.mjs).
import fs from 'node:fs';
import path from 'node:path';
import { equipeApi } from './equipe-api.mjs';
import { adminApi, ensureSuperadmin } from './admin-api.mjs';
import { startMailer } from './courrier.mjs';
import { createCinetPay, createPaymentHandler } from '../supabase/functions/cinetpay/core.js';

const DB = path.resolve(import.meta.dirname, '../supabase');

/** Applique les migrations pas encore passées, puis le catalogue des emplacements. */
export async function migrate(db, { superPassword } = {}) {
  // rôles déjà présents sur Supabase ; à créer dans une base neuve
  await db.query(`do $$ begin
    if not exists (select from pg_roles where rolname = 'anon') then create role anon; end if;
    if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated; end if;
    if not exists (select from pg_roles where rolname = 'service_role') then create role service_role; end if;
  end $$`);
  await db.query('create table if not exists public.local_migrations (name text primary key)');
  await db.query('alter table public.local_migrations enable row level security');
  // sur Supabase, les nouvelles tables sont ouvertes au site par défaut : celle-ci reste fermée
  await db.query('revoke all on public.local_migrations from anon, authenticated');
  const done = (await db.query('select name from public.local_migrations')).rows.map((r) => r.name);
  const applied = [];
  for (const f of fs.readdirSync(path.join(DB, 'migrations')).sort()) {
    if (done.includes(f)) continue;
    const client = await db.connect();
    try {
      await client.query('begin');
      await client.query(fs.readFileSync(path.join(DB, 'migrations', f), 'utf8'));
      await client.query('insert into public.local_migrations values ($1)', [f]);
      await client.query('commit');
      applied.push(f);
    } catch (e) {
      await client.query('rollback').catch(() => {});
      throw new Error(`Migration ${f} : ${e.message}`);
    } finally {
      client.release();
    }
  }
  await db.query(fs.readFileSync(path.join(DB, 'seed.sql'), 'utf8'));
  await ensureSuperadmin(db, superPassword);
  return applied;
}

/**
 * `db` : pool PostgreSQL avec les droits du serveur. `adminUrl` : adresse de l'espace admin (seule origine acceptée) ;
 * `siteUrl` : site client (liens des mails, retour de paiement) ; `publicUrl` : adresse de ce serveur vue d'Internet,
 * pour les notifications CinetPay ; `mail` : false pour ne pas envoyer de mails (essais).
 */
export function startCore({ db, adminUrl, siteUrl, publicUrl, cinetpay = {}, mail = true }) {
  const mailer = mail ? startMailer(db, adminUrl, siteUrl) : { flush() {}, async stop() {} };
  // délai de déblocage : les réservations sans acompte ni solde au bout de 7 jours sont remises en vente
  const releaser = setInterval(() => db.query('select release_expired()').catch(() => {}), 60 * 1000);

  /**
   * Appelle une fonction comme le fait Supabase : avec le rôle « anon », les paramètres JSON prenant le type déclaré.
   * Le rôle est pris dans une transaction (set local role) : valable aussi derrière le pooler de Supabase.
   */
  async function rpc(name, params = {}) {
    if (!/^[a-z_]+$/.test(name)) throw new Error('function_not_found');
    const { rows } = await db.query(`select pg_get_function_arguments(oid) a from pg_proc where proname = $1 and pronamespace = 'public'::regnamespace`, [name]);
    if (!rows.length) throw new Error('function_not_found');
    const names = rows[0].a ? rows[0].a.split(', ').map((x) => x.split(' ')[0]) : [];
    const sql = names.length ? `select public.${name}(${names.map((n) => `r.${n}`)}) v from json_to_record($1) as r(${rows[0].a})` : `select public.${name}() v`;
    const client = await db.connect();
    try {
      await client.query('begin');
      await client.query('set local role anon');
      const out = (await client.query(sql, names.length ? [JSON.stringify(params)] : [])).rows[0].v;
      await client.query('commit');
      return out;
    } catch (e) {
      await client.query('rollback').catch(() => {});
      throw e;
    } finally {
      client.release();
    }
  }

  // paiement en ligne : la même adresse que la fonction Supabase, avec les droits du serveur
  const service = async (name, params) =>
    (await db.query(`select public.${name}(${Object.keys(params).map((k, i) => `${k} => $${i + 1}`)}) v`, Object.values(params))).rows[0].v;
  const pay = createPaymentHandler({
    rpc: service,
    cinetpay: createCinetPay(cinetpay),
    siteUrl,
    notifyUrl: `${publicUrl}/functions/v1/cinetpay/notify`,
    onPaid: () => mailer.flush(),
  });

  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  /** Appels du site client et de CinetPay. Rend false si l'adresse n'est pas la sienne. */
  const team = equipeApi(db, mailer);
  async function handle(req, res) {
    const teamAction = req.url.match(/^\/equipe\/api\/([a-z]+)$/)?.[1];
    if (teamAction) return await team(req, res, teamAction), true;
    const action = req.url.match(/^\/functions\/v1\/cinetpay\/([a-z]+)$/)?.[1];
    const name = req.url.match(/^\/rest\/v1\/rpc\/([a-z_]+)$/)?.[1];
    if (!action && !name) return false;
    if (req.method === 'OPTIONS') return res.writeHead(204, headers).end(), true;
    let body = '';
    try {
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 100000) throw new Error('too_large');
      }
      if (action) {
        let params;
        try {
          params = JSON.parse(body || '{}');
        } catch {
          params = Object.fromEntries(new URLSearchParams(body)); // notification envoyée en formulaire
        }
        const out = await pay(action, params); // réponse calculée avant d'écrire l'en-tête
        res.writeHead(200, headers).end(JSON.stringify(out));
        return true;
      }
      const out = await rpc(name, JSON.parse(body || '{}'));
      res.writeHead(200, headers).end(JSON.stringify(out));
      if (name === 'create_order' || name === 'pay_entries') mailer.flush();
    } catch (e) {
      res.writeHead(400, headers).end(JSON.stringify({ message: e.message }));
    }
    return true;
  }

  return {
    rpc,
    pay,
    service,
    mailer,
    handle,
    adminApi: adminApi(db, mailer, adminUrl),
    async stop() {
      clearInterval(releaser);
      await mailer.stop();
    },
  };
}
