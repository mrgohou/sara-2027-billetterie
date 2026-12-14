// Espace admin : connexion par identifiant et mot de passe, puis gestion de la billetterie selon le rôle.
// - superadmin : tout, plus l'équipe, les ventes directes (hors ventes) et les réglages ;
// - commercial (user) : les emplacements que le superadmin lui a confiés et les réservations qui les contiennent.
// POST /api/<action>, en JSON.
import bwipjs from 'bwip-js';
import { randomBytes, randomInt, randomUUID, scryptSync, timingSafeEqual } from 'node:crypto';
import { ORDERS_SQL, mailError, transport } from './courrier.mjs';

const SESSION_MS = 12 * 3600 * 1000;
const COOKIE = 'sara-admin';
const EMAIL = /^[^\s@<>,;"]+@[^\s@<>,;"]+\.[^\s@<>,;"]{2,}$/;
const LOGIN = /^[a-z0-9][a-z0-9._-]{2,29}$/;
const PHONE = /^\+\d{8,15}$/;
const METHODS = ['orange', 'wave', 'mtn', 'moov', 'card', 'pispi', 'virement', 'cheque', 'especes', 'autre'];
/** Accès du superadmin au premier démarrage, demandés par l'organisateur. */
export const SUPERADMIN = { id: 'adminsara', password: 'sara2027' };
export const hash = (password, salt = randomBytes(16).toString('hex')) => `${salt}:${scryptSync(password, salt, 32).toString('hex')}`;
const same = (password, stored) => typeof password === 'string' && password.length <= 200 && timingSafeEqual(Buffer.from(hash(password, stored.split(':')[0])), Buffer.from(stored));
/** Mot de passe provisoire, lisible au téléphone : sans 0/O ni 1/l. */
function temporaryPassword() {
  const abc = 'abcdefghjkmnpqrstuvwxyz23456789';
  return Array.from({ length: 3 }, () => Array.from({ length: 4 }, () => abc[randomInt(abc.length)]).join('')).join('-');
}

class Refus extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}
const need = (ok, message, status) => {
  if (!ok) throw new Refus(message, status);
};

/**
 * Crée le superadmin s'il n'existe pas encore. En ligne, `password` vient du réglage SUPERADMIN_PASSWORD :
 * le mot de passe de départ de cet ordinateur est écrit dans le code, il ne doit jamais ouvrir l'espace en ligne.
 */
export async function ensureSuperadmin(db, password = SUPERADMIN.password) {
  await db.query(`insert into accounts (id, name, role, password, temporary) select $1, 'Superadmin', 'super', $2, false
    where not exists (select 1 from accounts where role = 'super')`, [SUPERADMIN.id, hash(password)]);
}

/** `origin` : seule adresse acceptée. `mailer` : file des mails. */
export function adminApi(db, mailer, origin) {
  /** Verdict de scan complété : photo du membre (badge nominatif) et compteurs du jour. */
  const verdict = async (r) => {
    if (r.member?.id) {
      const photo = (await db.query(`select translate(encode(photo, 'base64'), E'\\n', '') p from team_members where id = $1`, [r.member.id])).rows[0]?.p;
      if (photo) r.member.photo = `data:image/jpeg;base64,${photo}`;
    }
    return { ...r, stats: (await db.query('select scan_stats() s')).rows[0].s };
  };
  const sessions = new Map(); // jeton → { until, id }
  const secure = origin.startsWith('https:');
  const host = new URL(origin).host;
  const failures = new Map(); // identifiant → { n, until }
  const settings = async () => (await db.query('select * from admin_settings')).rows[0];
  const account = async (id) => (await db.query('select * from accounts where id = $1', [id])).rows[0];
  const me = (a) => ({ id: a.id, name: a.name, role: a.role, temporary: a.temporary, email: a.email, phone: a.phone });
  /** Coordonnées d'un membre de l'équipe : données aux clients dans les mails. */
  const contact = ({ email, phone }) => {
    const out = { email: String(email ?? '').trim().toLowerCase().slice(0, 120), phone: String(phone ?? '').trim() };
    need(!out.email || EMAIL.test(out.email), 'E-mail du commercial incomplet.');
    need(!out.phone || PHONE.test(out.phone), 'Téléphone du commercial à vérifier, au format +225…');
    return out;
  };

  function open(res, id) {
    const token = randomBytes(32).toString('hex');
    sessions.set(token, { until: Date.now() + SESSION_MS, id });
    // en HTTPS, le jeton ne part jamais en clair
    res.setHeader('Set-Cookie', `${COOKIE}=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=${SESSION_MS / 1000}${secure ? '; Secure' : ''}`);
  }
  const closeSessions = (id, keep) => {
    for (const [t, s] of sessions) if (s.id === id && t !== keep) sessions.delete(t);
  };
  const newPassword = (password) => need(typeof password === 'string' && password.length >= 10 && password.length <= 200, 'Choisissez un mot de passe d’au moins 10 caractères.');

  const publics = {
    async state(_, { session }) {
      const a = session && (await account(session.id));
      return { logged: !!a?.active, me: a?.active ? me(a) : null };
    },
    async login({ id, password }, { res }) {
      const login = String(id ?? '').trim().toLowerCase();
      const f = failures.get(login);
      if (f && f.until > Date.now()) throw new Refus('Trop d’essais. Réessayez dans une minute.', 429);
      const a = LOGIN.test(login) && (await account(login));
      if (!a || !a.active || !same(password, a.password)) {
        const n = (f?.n ?? 0) + 1;
        failures.set(login, n >= 5 ? { n: 0, until: Date.now() + 60000 } : { n, until: 0 });
        throw new Refus(a && !a.active ? 'Ce compte est désactivé. Adressez-vous au superadmin.' : 'Identifiant ou mot de passe incorrect.', 403);
      }
      failures.delete(login);
      open(res, a.id);
      return me(a);
    },
    /** Mot de passe oublié : la demande part au superadmin, seul à pouvoir en donner un nouveau. */
    async forgot({ id }) {
      await db.query(`update accounts set reset_requested = true where id = $1 and role = 'user' and active`, [String(id ?? '').trim().toLowerCase()]);
      return { message: 'Demande transmise au superadmin. Il vous donnera un mot de passe provisoire.' };
    },
  };

  const actions = {
    async logout(_, { token }) {
      sessions.delete(token);
    },
    async password({ current, password }, { user, token }) {
      need(same(current, user.password), 'Mot de passe actuel incorrect.');
      newPassword(password);
      need(current !== password, 'Choisissez un mot de passe différent du précédent.');
      await db.query('update accounts set password = $2, temporary = false, reset_requested = false where id = $1', [user.id, hash(password)]);
      closeSessions(user.id, token);
    },
    async data(_, { user }) {
      const sup = user.role === 'super';
      await db.query('select release_expired()'); // délais de déblocage dépassés : emplacements remis en vente
      const [orders, stands, catalog, s, accounts, notes] = await Promise.all([
        db.query(`${ORDERS_SQL} ${sup ? '' : 'where exists (select 1 from order_stands os join stands st on st.id = os.stand_id where os.order_id = o.id and st.assigned_to = $1)'} order by o.created_at desc`, sup ? [] : [user.id]),
        db.query(`select s.id, s.cat, s.area, s.price, s.sector, s.assigned_to "assignedTo", case when s.order_id is not null then 'reserved' when s.blocked then 'blocked'
          when exists (select 1 from holds h where h.stand_id = s.id and h.expires_at > now()) then 'held' else 'free' end state, o.code
          from stands s left join orders o on o.id = s.order_id ${sup ? '' : 'where s.assigned_to = $1'} order by s.cat, s.id`, sup ? [] : [user.id]),
        db.query('select catalog() c'),
        settings(),
        sup ? db.query(`select id, name, role, active, temporary, email, phone, reset_requested "resetRequested", created_at "createdAt" from accounts order by role, created_at`) : { rows: [] },
        db.query(`select n.id, n.kind, n.amount, n.at, n.read_at "readAt", n.order_id "order" from notifications n where n.account = $1 order by n.id desc limit 60`, [user.id]),
      ]);
      const out = { me: me(user), orders: orders.rows, stands: stands.rows, catalog: catalog.rows[0].c, notifications: notes.rows, now: new Date().toISOString() };
      if (!sup) return out;
      return { ...out, accounts: accounts.rows, email: s.email, smtp: s.smtp && { ...s.smtp, pass: undefined }, payment: s.payment };
    },
    async status({ id, status }, { user, order }) {
      need(['new', 'contacted', 'confirmed', 'withdrawn', 'cancelled'].includes(status), 'État inconnu.');
      await order(id);
      await db.query('select set_order_status($1, $2, $3)', [id, status, user.id]);
      mailer.flush();
    },
    /** Paiement reçu : acompte s'il reste à payer, solde sinon. `at` : date et heure du paiement. */
    async pay({ id, amount, method, at }, { user, order }) {
      need(Number.isInteger(amount) && amount > 0, 'Montant : un nombre entier de FCFA.');
      need(METHODS.includes(method), 'Choisissez le canal de paiement.');
      const when = at ? new Date(at) : new Date();
      need(!Number.isNaN(when.getTime()) && when.getTime() <= Date.now() + 60000, 'Date du paiement incorrecte : elle ne peut pas être dans le futur.');
      await order(id);
      const { rows } = await db.query('select add_payment($1, $2, $3, $4, $5) status', [id, amount, method, when, user.id]);
      mailer.flush();
      return { status: rows[0].status };
    },
    /** Remboursement d'un client désisté : en cours, puis remboursé. */
    async refund({ id, refund }, { user, order }) {
      need(['pending', 'done'].includes(refund), 'État de remboursement inconnu.');
      await order(id);
      await db.query('select set_refund($1, $2, $3)', [id, refund, user.id]);
    },
    /** Alertes lues : toutes, ou celles d'une réservation. */
    async seen({ order: id }, { user }) {
      await db.query(`update notifications set read_at = now() where account = $1 and read_at is null ${id ? 'and order_id = $2' : ''}`, id ? [user.id, id] : [user.id]);
    },
    /** Ses propres coordonnées, données aux clients. */
    async profile(body, { user }) {
      const c = contact(body);
      await db.query('update accounts set email = $2, phone = $3 where id = $1', [user.id, c.email, c.phone]);
      mailer.flush();
    },
    async note({ id, note }, { order }) {
      await order(id);
      await db.query('update orders set note = $2 where id = $1', [id, String(note).slice(0, 2000)]);
    },
    async resend({ id }, { order }) {
      need((await settings()).smtp, 'La messagerie n’est pas encore réglée. Le superadmin s’en occupe dans les réglages.');
      await order(id);
      await db.query(`update mails set sent_at = null, attempts = 0, error = '' where order_id = $1`, [id]);
      await mailer.flush();
    },
    // ---------- superadmin seulement ----------
    async block({ id, blocked }) {
      await db.query('select block_stand($1, $2)', [id, blocked === true]);
    },
    async catalog({ rates, tickets, startDate, provisional }) {
      for (const v of Object.values(rates)) need(Number.isInteger(v) && v >= 100 && v <= 10000000 && v % 100 === 0, 'Prix au m² : un multiple de 100 FCFA.');
      for (const v of Object.values(tickets)) need(Number.isInteger(v) && v >= 1 && v <= 1000000, 'Prix d’une entrée : un nombre entier de FCFA.');
      need(!startDate || /^\d{4}-\d\d-\d\d$/.test(startDate), 'Date incorrecte.');
      await db.query('select set_catalog($1, $2, $3, $4)', [rates, tickets, startDate || null, provisional === true]);
    },
    async mail({ email, host, port, user, pass, from }) {
      need(EMAIL.test(email ?? ''), 'Adresse de réception incomplète.');
      need(EMAIL.test(from ?? ''), 'Adresse d’expédition incomplète.');
      need(/^[a-z0-9.-]{1,200}$/i.test(host ?? ''), 'Serveur d’envoi incorrect.');
      need(Number.isInteger(port) && port > 0 && port < 65536, 'Port incorrect.');
      const old = (await settings()).smtp;
      // mot de passe laissé vide : on garde l'ancien, pour la même messagerie seulement
      const kept = old?.host === host && old?.user === user ? old.pass : '';
      const smtp = { host, port, user: String(user ?? ''), pass: pass || kept, from };
      try {
        await transport(smtp).sendMail({ from: { name: 'SARA 2027', address: from }, to: email, subject: 'SARA 2027 : la messagerie fonctionne', text: 'Les confirmations de réservation partiront de cette adresse.' });
      } catch (e) {
        // cause lisible dans la fenêtre du serveur, sans le mot de passe
        console.warn(`Messagerie refusée (${host}:${port}, ${from}) : ${e.code ?? ''} ${e.responseCode ?? ''} ${String(e.response ?? e.message).slice(0, 200)}`);
        throw new Refus(mailError(e));
      }
      await db.query('update admin_settings set email = $1, smtp = $2', [email, smtp]);
      await db.query('update mails set attempts = 0 where sent_at is null');
      mailer.flush();
    },
    /** Coordonnées bancaires et QR code PI-SPI montrés aux exposants sur leur lien de paiement. */
    async payment({ bank, pispi }) {
      const text = (v, max = 80) => String(v ?? '').trim().slice(0, max);
      const qr = String(pispi?.qr ?? '');
      need(!qr || (/^data:image\/(png|jpeg|webp);base64,[a-z0-9+/=]+$/i.test(qr) && qr.length < 700000), 'Le QR code doit être une image PNG ou JPG de moins de 500 Ko.');
      const payment = {
        bank: { name: text(bank?.name), holder: text(bank?.holder), iban: text(bank?.iban, 60), bic: text(bank?.bic, 20) },
        pispi: { alias: text(pispi?.alias), qr },
      };
      await db.query('update admin_settings set payment = $1', [payment]);
    },
    /** Nouveau commercial : identifiant, nom et emplacements confiés. Renvoie son mot de passe provisoire, à lui transmettre. */
    async createUser({ id, name, stands, email, phone }) {
      const login = String(id ?? '').trim().toLowerCase();
      need(LOGIN.test(login), 'Identifiant : 3 à 30 caractères, lettres sans accent, chiffres, point, tiret.');
      need(String(name ?? '').trim(), 'Indiquez le nom du commercial.');
      need(!(await account(login)), 'Cet identifiant existe déjà.');
      need(stands === undefined || (Array.isArray(stands) && stands.length <= 600), 'Liste d’emplacements incorrecte.');
      const c = contact({ email, phone });
      const password = temporaryPassword();
      await db.query(`insert into accounts (id, name, role, password, email, phone) values ($1, $2, 'user', $3, $4, $5)`, [login, String(name).trim().slice(0, 60), hash(password), c.email, c.phone]);
      await actions.assign({ id: login, stands: stands ?? [] });
      return { id: login, password };
    },
    /** Emplacements confiés : la liste remplace la précédente. */
    async assign({ id, stands }) {
      need(Array.isArray(stands) && stands.length <= 600 && stands.every((s) => typeof s === 'string'), 'Liste d’emplacements incorrecte.');
      const a = await account(id);
      need(a?.role === 'user', 'Commercial introuvable.');
      await db.query('update stands set assigned_to = null where assigned_to = $1 and id <> all ($2)', [a.id, stands]);
      await db.query('update stands set assigned_to = $1 where id = any ($2)', [a.id, stands]);
    },
    async rename({ id, name, email, phone }) {
      need(String(name ?? '').trim(), 'Indiquez le nom du commercial.');
      const c = contact({ email, phone });
      await db.query(`update accounts set name = $2, email = $3, phone = $4 where id = $1 and role = 'user'`, [id, String(name).trim().slice(0, 60), c.email, c.phone]);
      mailer.flush();
    },
    async resetPassword({ id }) {
      const a = await account(id);
      need(a?.role === 'user', 'Commercial introuvable.');
      const password = temporaryPassword();
      await db.query('update accounts set password = $2, temporary = true, reset_requested = false where id = $1', [id, hash(password)]);
      closeSessions(id);
      return { id, password };
    },
    async setActive({ id, active }) {
      const a = await account(id);
      need(a?.role === 'user', 'Commercial introuvable.');
      await db.query('update accounts set active = $2 where id = $1', [id, active === true]);
      if (active !== true) closeSessions(id);
    },
    /**
     * Contrôle : billet ou badge lu à un poste (entrée principale ou espace). Tout compte actif de l'équipe peut scanner.
     * Pour un badge nominatif, la photo du membre est jointe.
     */
    async scan({ code, checkpoint }, { user }) {
      need(typeof checkpoint === 'string' && checkpoint, 'Choisissez votre poste.');
      need(typeof code === 'string' && code.length <= 80, 'Code illisible.');
      return verdict((await db.query('select scan($1, $2, $3, false) r', [code, checkpoint, user.id])).rows[0].r);
    },
    /** Postes de contrôle actifs : l'entrée principale, puis les espaces. */
    async checkpoints() {
      return (await db.query('select id, name, kind from checkpoints where active order by position')).rows;
    },
    /** Tous les postes, inactifs compris : écran « Postes » de l'espace admin. */
    async allCheckpoints() {
      return (await db.query('select id, name, kind, active, position from checkpoints order by position, name')).rows;
    },
    /** Ajout ou modification d'un poste. L'entrée principale reste active et de type « main ». */
    async saveCheckpoint({ id, name, kind, active }) {
      const label = String(name ?? '').trim().replace(/\s+/g, ' ').slice(0, 60);
      need(label, 'Donnez un nom au poste.');
      need(['main', 'space'].includes(kind), 'Type de poste inconnu.');
      if (id) {
        const cur = (await db.query('select kind from checkpoints where id = $1', [id])).rows[0];
        need(cur, 'Poste introuvable.', 404);
        need(id !== 'main' || (active !== false && kind === 'main'), 'L’entrée principale reste active et ne change pas de type.');
        need(id === 'main' || kind === 'space', 'Il n’y a qu’une entrée principale.');
        await db.query('update checkpoints set name = $2, active = $3 where id = $1', [id, label, active !== false]);
        return { id };
      }
      need(kind === 'space', 'Il n’y a qu’une entrée principale.');
      const slug = label.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'poste';
      let nid = slug;
      for (let k = 2; (await db.query('select 1 from checkpoints where id = $1', [nid])).rows.length; k++) nid = `${slug}-${k}`;
      await db.query(`insert into checkpoints (id, name, kind, active, position) values ($1, $2, 'space', $3, (select coalesce(max(position), 0) + 1 from checkpoints))`, [nid, label, active !== false]);
      return { id: nid };
    },
    /** Parcours d'un billet ou d'un badge : par code, n° de réservation ou nom. */
    async journey({ q }) {
      const query = String(q ?? '').trim().slice(0, 60);
      need(query.length >= 2, 'Tapez au moins 2 caractères.');
      return (await db.query('select journey($1) j', [query])).rows[0].j ?? [];
    },
    /** Renvoie au client le mail de réservation, qui porte le lien du formulaire d'équipe. */
    async sendTeamLink({ id }, { order }) {
      await order(id);
      await db.query(`insert into mails (order_id, kind, recipient) values ($1, 'booked', 'client')`, [id]);
      mailer.flush();
    },
    /** Badges accordés en plus du quota de la surface. */
    async extraBadges({ id, n }, { order }) {
      need(Number.isInteger(n) && n >= 0 && n <= 20, 'Badges en plus : un nombre entier de 0 à 20.');
      await order(id);
      await db.query('update orders set extra_badges = $2 where id = $1', [id, n]);
      return { quota: (await db.query('select team_quota($1) q', [id])).rows[0].q };
    },
    /** Exposant sans badge lisible : recherche par entreprise, n° de réservation ou nom d'un membre (réservations soldées). */
    async searchBadges({ q }) {
      const query = String(q ?? '').trim().slice(0, 60);
      need(query.length >= 2, 'Tapez au moins 2 caractères.');
      const { rows } = await db.query(`
        select o.code, o.company, o.first_name "first", o.last_name "last", o.status,
          json_agg(json_build_object('id', m.id, 'first', m.first_name, 'last', m.last_name, 'role', m.role,
            'photo', 'data:image/jpeg;base64,' || translate(encode(m.photo, 'base64'), E'\n', '')) order by m.last_name, m.first_name) members
        from orders o join team_members m on m.order_id = o.id and m.replaced_at is null
        where o.status = 'paid' and (o.code ilike '%' || $1 || '%' or coalesce(o.company, '') ilike '%' || $1 || '%'
          or exists (select 1 from team_members x where x.order_id = o.id and x.replaced_at is null
            and (x.first_name || ' ' || x.last_name || ' ' || x.last_name || ' ' || x.first_name) ilike '%' || $1 || '%'))
        group by o.id order by o.company nulls last, o.code limit 10`, [query]);
      return rows;
    },
    /** Passage enregistré à la main (badge illisible, exposant reconnu sur photo). */
    async manualPass({ member, checkpoint }, { user }) {
      need(typeof checkpoint === 'string' && checkpoint, 'Choisissez votre poste.');
      const m = typeof member === 'string' && /^[0-9a-f-]{36}$/i.test(member)
        ? (await db.query('select badge_code from team_members where id = $1 and replaced_at is null', [member])).rows[0]
        : null;
      need(m, 'Membre introuvable : son badge a peut-être été remplacé.', 404);
      return verdict((await db.query('select scan($1, $2, $3, true) r', [m.badge_code, checkpoint, user.id])).rows[0].r);
    },
    async scanStats() {
      const { rows } = await db.query(`select scan_stats() s, to_char(start_date, 'YYYY-MM-DD') d from settings`);
      return { stats: rows[0].s, startDate: rows[0].d };
    },
    /**
     * Contrôle des entrées dans l'espace admin : chiffres, billets émis par jour, derniers passages,
     * et recherche d'un billet (code, réservation ou nom). Tout compte actif de l'équipe y a accès.
     */
    async entries({ q } = {}) {
      const query = String(q ?? '').trim().slice(0, 60);
      const HOLDER = `case when t.kind = 'exhibitor' then coalesce(nullif(o.company, ''), trim(o.first_name || ' ' || o.last_name)) else trim(o.first_name || ' ' || o.last_name) end`;
      const COLS = `t.code, t.kind, t.type, t.day, t.seq, t.used_at "usedAt", a.name "usedBy", o.code "order", o.status, ${HOLDER} holder,
        (select count(*)::int from tickets x where x.order_id = t.order_id) "count"`;
      const FROM = 'from tickets t join orders o on o.id = t.order_id left join accounts a on a.id = t.used_by';
      const [head, days, passages, found] = await Promise.all([
        db.query(`select scan_stats() stats, to_char((select start_date from settings), 'YYYY-MM-DD') "startDate",
          count(*) filter (where t.kind = 'visitor')::int "visitors", count(*) filter (where t.kind = 'exhibitor')::int "exhibitors",
          count(*) filter (where t.kind = 'visitor' and t.used_at is not null)::int "visitorsIn", count(*) filter (where t.kind = 'exhibitor' and t.used_at is not null)::int "exhibitorsIn",
          count(*) filter (where o.status <> 'paid')::int "void"
          from tickets t join orders o on o.id = t.order_id`),
        db.query(`select t.day, count(*)::int issued, count(t.used_at)::int used,
          count(*) filter (where t.type = 'adulte')::int adults, count(*) filter (where t.type = 'enfant')::int children
          from tickets t join orders o on o.id = t.order_id where t.kind = 'visitor' and o.status = 'paid' group by t.day order by t.day`),
        db.query(`select ${COLS} ${FROM} where t.used_at is not null order by t.used_at desc limit 100`),
        query.length >= 3
          ? db.query(`select ${COLS} ${FROM} where t.code = ticket_normalize($1) or t.code ilike '%' || $1 || '%' or o.code ilike '%' || $1 || '%'
              or (o.first_name || ' ' || o.last_name || ' ' || coalesce(o.company, '')) ilike '%' || $1 || '%' order by o.created_at desc, t.seq limit 50`, [query])
          : null,
      ]);
      return { ...head.rows[0], days: days.rows, passages: passages.rows, found: found?.rows ?? null };
    },
    /** Liens et QR codes des deux applis de contrôle (Entrée principale, Espaces), à ouvrir sur les téléphones des agents. */
    async appLink() {
      const link = async (page) => {
        const url = `${origin.replace(/\/$/, '')}/${page}`;
        const png = await bwipjs.toBuffer({ bcid: 'qrcode', text: url, scale: 6, eclevel: 'M', paddingwidth: 2, paddingheight: 2 });
        return { url, qr: `data:image/png;base64,${png.toString('base64')}` };
      };
      return { entree: await link('controle-entree.html'), espaces: await link('controle-espaces.html') };
    },
    /** Annule un passage enregistré par erreur. */
    async unscan({ code }, { user }) {
      need(typeof code === 'string' && code.length <= 80, 'Code illisible.');
      need((await db.query('select scan_cancel($1, $2) ok', [code, user.id])).rows[0].ok, 'Aucun passage accepté aujourd’hui pour ce code.');
      return { stats: (await db.query('select scan_stats() s')).rows[0].s };
    },
    /** Hors vente : le superadmin vend directement des emplacements libres. */
    async directSale({ stands, buyer, paid }, { user }) {
      need(Array.isArray(stands) && stands.length > 0 && stands.length <= 50, 'Choisissez au moins un emplacement.');
      const b = buyer ?? {};
      need(String(b.company ?? '').trim() && String(b.last ?? '').trim(), 'Indiquez l’entreprise et le nom du contact.');
      need(EMAIL.test(String(b.email ?? '').trim()), 'E-mail du client incomplet.');
      need(/^\+\d{8,15}$/.test(b.tel ?? ''), 'Téléphone du client à vérifier, au format +225…');
      const { rows } = await db.query('select direct_sale($1, $2, $3, $4, $5) code', [randomUUID(), b, stands, paid === true, user.id]);
      mailer.flush();
      return { code: rows[0].code };
    },
  };
  const SUPER_ONLY = new Set(['unscan', 'saveCheckpoint', 'extraBadges', 'allCheckpoints', 'block', 'catalog', 'mail', 'payment', 'createUser', 'assign', 'rename', 'resetPassword', 'setActive', 'directSale']);
  const BIG = new Set(['payment']); // image du QR code
  const DB_ERRORS = {
    stand_unavailable: 'Cet emplacement vient d’être pris ou retiré de la vente.',
    order_not_found: 'Réservation introuvable.',
    invalid_buyer: 'Coordonnées du client incomplètes.',
    invalid_status: 'Cet état ne s’applique pas à cette réservation.',
    already_paid: 'Le client a déjà payé : il peut solder ou se désister, pas revenir en arrière.',
    not_payable: 'Cette réservation ne peut plus recevoir de paiement.',
    bad_amount: 'Montant trop élevé : il dépasse le reste à solder.',
    bad_checkpoint: 'Choisissez votre poste.',
  };

  return async function handle(req, res, next) {
    const name = req.url.match(/^\/api\/([a-zA-Z]+)$/)?.[1];
    if (!req.url.startsWith('/api')) return next();
    const reply = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }).end(JSON.stringify(body));
    };
    // une autre page ouverte dans le navigateur ne peut pas agir à la place de l'administrateur
    // en ligne, l'hébergeur termine le HTTPS : on compare l'hôte demandé, pas le protocole
    if (req.method !== 'POST' || req.headers.origin !== origin || req.headers.host !== host) return reply(403, { message: 'Accès refusé.' });
    try {
      let body = '';
      const max = BIG.has(name) ? 800000 : 20000;
      for await (const chunk of req) {
        body += chunk;
        if (body.length > max) throw new Refus('Demande trop longue.');
      }
      const token = req.headers.cookie?.match(new RegExp(`${COOKIE}=([0-9a-f]{64})`))?.[1];
      const s = sessions.get(token);
      const session = s && s.until > Date.now() ? s : null;
      const ctx = { res, token, session };
      let action = Object.hasOwn(publics, name) && publics[name];
      if (!action) {
        const user = session && (await account(session.id));
        if (!user?.active) throw new Refus('Reconnectez-vous.', 401);
        action = Object.hasOwn(actions, name) && actions[name];
        need(action, 'Action inconnue.', 404);
        // mot de passe provisoire : rien d'autre tant qu'il n'est pas changé
        need(!user.temporary || ['password', 'logout'].includes(name), 'Choisissez d’abord votre mot de passe.', 403);
        need(user.role === 'super' || !SUPER_ONLY.has(name), 'Réservé au superadmin.', 403);
        ctx.user = user;
        // un commercial n'agit que sur les réservations qui contiennent ses emplacements
        ctx.order = async (id) => {
          const ok = user.role === 'super'
            ? (await db.query('select 1 from orders where id = $1', [id])).rowCount
            : (await db.query('select 1 from order_stands os join stands s on s.id = os.stand_id where os.order_id = $1 and s.assigned_to = $2', [id, user.id])).rowCount;
          need(ok, 'Réservation introuvable.', 404);
        };
      }
      reply(200, (await action(JSON.parse(body || '{}'), ctx)) ?? {});
    } catch (e) {
      if (!(e instanceof Refus) && !DB_ERRORS[e.message]) console.error(`Admin ${name} :`, e.message);
      reply(e.status ?? 400, { message: e instanceof Refus ? e.message : (DB_ERRORS[e.message] ?? 'Action impossible. Réessayez.') });
    }
  };
}
