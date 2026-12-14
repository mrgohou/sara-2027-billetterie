// Vérifie les règles de réservation sur un vrai PostgreSQL, avec des acheteurs simultanés.   npm run test:serveur
import { randomUUID as uuid } from 'node:crypto';
import http from 'node:http';
import { FAKE_KEY, FAKE_PASSWORD, startFakeCinetPay } from './cinetpay-essai.mjs';
import { startSink } from './messagerie-essai.mjs';
import { startLocal } from './serveur-local.mjs';
import { createPaymentHandler } from '../supabase/functions/cinetpay/core.js';

const SPACE = 'http://localhost:5198';
const fake = await startFakeCinetPay(5195);
const s = await startLocal({ port: 5197, dbPort: 5497, adminUrl: SPACE, cinetpay: { apiKey: FAKE_KEY, apiPassword: FAKE_PASSWORD, baseUrl: fake.url } });
const sink = await startSink(5199);
const space = http.createServer((req, res) => s.adminApi(req, res, () => res.writeHead(404).end()));
await new Promise((resolve) => space.listen(5198, 'localhost', resolve));
let failures = 0;
const check = (label, ok, detail = '') => {
  console.log(`${ok ? '  ok  ' : '  RATÉ'} ${label}${ok || detail === '' ? '' : ` (${detail})`}`);
  if (!ok) failures++;
};
const err = (p) => p.then(() => 'aucune erreur', (e) => e.message);
const refused = async (label, p, code) => {
  const m = await err(p);
  check(label, m === code, m);
};
const price = async (id) => (await s.admin.query('select price from stands where id = $1', [id])).rows[0].price;
const buyer = { first: 'Awa', last: 'Test', company: 'Ferme test', species: 'Bovins', email: 'awa@example.com', tel: '+2250700000000' };
const order = (session, stands, entries, total, id = uuid(), b = buyer) =>
  s.rpc('create_order', { p_session: session, p_order: id, p_buyer: b, p_stands: stands, p_entries: entries, p_total: total });
const hold = (session, ids) => s.rpc('hold_stands', { p_session: session, p_ids: ids });
const expire = (session) => s.admin.query(`update holds set expires_at = now() - interval '1 second' where session_id = $1`, [session]);

try {
  const [a, b] = [uuid(), uuid()];
  check('tout est libre au départ', JSON.stringify(await s.rpc('availability', { p_session: null })) === '{"sold":[],"held":[]}');

  // 40 acheteurs veulent le même emplacement au même instant
  const race = await Promise.allSettled(Array.from({ length: 40 }, () => hold(uuid(), ['H-100', 'H-102'])));
  check('40 acheteurs simultanés : un seul obtient l’emplacement', race.filter((r) => r.status === 'fulfilled').length === 1);
  check('les 39 autres sont prévenus', race.filter((r) => r.reason?.message === 'stand_unavailable').length === 39);

  const h = await hold(a, ['H-120', 'ME-20']);
  check('gardés 10 minutes', h.ids.length === 2 && h.seconds >= 598 && h.seconds <= 600, JSON.stringify(h));
  await refused('tout ou rien : un pris, un libre', hold(b, ['H-120', 'H-122']), 'stand_unavailable');
  check('le libre n’est pas resté bloqué', !(await s.rpc('availability', { p_session: null })).held.includes('H-122'));
  await refused('emplacement inconnu', hold(b, ['ZZ-1']), 'stand_unavailable');
  await refused('6 emplacements au plus', hold(a, ['A01', 'A02', 'A03', 'A04', 'A05']), 'too_many_stands');
  await s.rpc('release_stands', { p_session: b, p_ids: ['H-120'] });
  check('impossible de libérer l’emplacement d’un autre', (await s.rpc('availability', { p_session: null })).held.includes('H-120'));
  check('l’acheteur peut reprendre les siens', !(await s.rpc('availability', { p_session: a })).held.includes('H-120') && (await hold(a, ['H-120'])).ids.length === 2);
  const x1 = await s.rpc('extend_hold', { p_session: a });
  const x2 = await s.rpc('extend_hold', { p_session: a });
  check('+ 5 min, une seule fois', x1.seconds > 890 && x2.seconds <= x1.seconds && x2.extended);

  // une commande ne mélange plus stands et entrées : la réservation de stands n'a pas d'entrées
  const total = (await price('H-120')) + (await price('ME-20'));
  const entries = [];
  await refused('commande mixte stands + entrées refusée', order(a, ['H-130'], [{ day: 1, type: 'adulte', qty: 1 }], (await price('H-130')) + 1000), 'mixed_order');
  await refused('prix modifié par le navigateur', order(a, ['H-120', 'ME-20'], entries, 1), 'price_changed');
  await refused('emplacement gardé par un autre', order(b, ['H-120'], [], await price('H-120')), 'hold_expired');
  await refused('entrées négatives', order(b, [], [{ day: 1, type: 'adulte', qty: -2 }], -2000), 'invalid_request');
  await refused('jour inexistant', order(b, [], [{ day: 11, type: 'adulte', qty: 1 }], 1000), 'invalid_request');
  await refused('commande vide', order(b, [], [], 0), 'invalid_request');
  await refused('e-mail invalide', order(b, [], [{ day: 1, type: 'adulte', qty: 1 }], 1000, uuid(), { ...buyer, email: 'awa' }), 'invalid_buyer');
  await refused('espèce exigée pour le bétail', order(a, ['H-120', 'ME-20'], entries, total, uuid(), { ...buyer, species: '' }), 'invalid_buyer');

  const id = uuid();
  const twice = await Promise.all([1, 2, 3].map(() => order(a, ['H-120', 'ME-20'], entries, total, id)));
  check('réservation envoyée trois fois : pas de doublon', (await s.admin.query('select 1 from orders')).rowCount === 1 && twice.every((o) => o.code === twice[0].code) && /^SARA-[0-9A-F]{8}$/.test(twice[0].code));
  await refused('réservation d’un autre', order(b, ['H-120'], [], 1, id), 'invalid_request');
  const free = async (x) => !(await s.rpc('availability', { p_session: null })).sold.includes(x);
  check('emplacements réservés aussitôt', !(await free('H-120')) && !(await free('ME-20')) && !(await s.rpc('availability', { p_session: null })).held.includes('H-120'));
  await refused('un emplacement réservé ne se reprend pas', hold(b, ['H-120']), 'stand_unavailable');
  check('le client n’attend pas de mail tant que la messagerie n’est pas réglée', twice[0].mail === false);

  // délai dépassé
  await hold(a, ['A01']);
  await expire(a);
  check('délai dépassé : de nouveau libre', !(await s.rpc('availability', { p_session: null })).held.includes('A01') && !(await s.rpc('my_hold', { p_session: a })).ids.length);
  await hold(b, ['A01']);
  await refused('réservation trop tardive refusée', order(a, ['A01'], [], await price('A01')), 'hold_expired');
  check('le nouvel acheteur garde son emplacement', (await s.rpc('my_hold', { p_session: b })).ids.join() === 'A01');

  // ---------- espace admin ----------
  let cookie = '';
  /** Réponse en liste : l'aide `admin` l'étale en objet { 0: …, 1: …, status }. */
  const rows = (x) => Object.keys(x).filter((k) => /^\d+$/.test(k)).map((k) => x[k]);
  const admin = async (action, body = {}, headers = {}) => {
    const res = await fetch(`${SPACE}/api/${action}`, { method: 'POST', headers: { Origin: SPACE, Cookie: cookie, ...headers }, body: JSON.stringify(body) });
    cookie = res.headers.get('set-cookie')?.split(';')[0] ?? cookie;
    return { status: res.status, ...(await res.json()) };
  };
  check('données refusées sans connexion', (await admin('data')).status === 401);
  check('mauvais mot de passe refusé', (await admin('login', { id: 'adminsara', password: 'faux' })).status === 403);
  const me = await admin('login', { id: 'adminsara', password: 'sara2027' });
  check('superadmin : adminsara / sara2027', me.status === 200 && me.role === 'super' && !me.temporary);
  check('demande venue d’un autre site refusée', (await admin('data', {}, { Origin: 'http://localhost:5176' })).status === 403);
  let d = await admin('data');
  check('la réservation arrive dans l’espace admin', d.orders.length === 1 && d.orders[0].status === 'new' && d.orders[0].stands.length === 2 && d.orders[0].entries.length === 0 && d.orders[0].phone === buyer.tel);
  check('aucun mot de passe ne sort', !JSON.stringify(d).includes('sara2027') && !JSON.stringify(d.accounts).includes('password'));
  check('chaque emplacement porte son espace', d.stands.find((x) => x.id === 'ME-20').sector === 'betail' && d.stands.filter((x) => x.sector === 'engins').length === 24);

  // mails
  check('messagerie injoignable : rien n’est enregistré', /injoignable/.test((await admin('mail', { email: 'admin@example.com', from: 'sara@example.com', host: 'localhost', port: 5196, user: '', pass: '' })).message) && !(await admin('data')).smtp);
  const smtp = await admin('mail', { email: 'admin@example.com', from: 'sara@example.com', host: 'localhost', port: 5199, user: '', pass: '' });
  check('messagerie réglée, mail d’essai reçu', smtp.status === 200 && sink.mails[0]?.to === 'admin@example.com', JSON.stringify(smtp));
  await s.mailer.flush();
  const about = (code) => sink.mails.filter((m) => m.raw.includes(code)).map((m) => m.to).sort().join();
  check('les mails en attente partent : client et admin', about(twice[0].code) === 'admin@example.com,awa@example.com', about(twice[0].code));
  // entrées visiteurs : payées en ligne, puis reçu par mail
  const visitId = uuid();
  const visit = await order(b, [], [{ day: 1, type: 'adulte', qty: 1 }], 1000, visitId, { ...buyer, first: '<b>Awa</b>' });
  await s.mailer.flush();
  check('entrées non payées : aucun mail', about(visit.code) === '', about(visit.code));
  await refused('moyen de paiement inconnu', s.rpc('pay_entries', { p_session: b, p_order: visitId, p_method: 'bitcoin' }), 'invalid_request');
  await refused('paiement de la commande d’un autre', s.rpc('pay_entries', { p_session: a, p_order: visitId, p_method: 'wave' }), 'order_not_found');
  await refused('une réservation de stands ne se paie pas comme des entrées', s.rpc('pay_entries', { p_session: a, p_order: id, p_method: 'wave' }), 'invalid_request');
  await Promise.all([1, 2].map(() => s.rpc('pay_entries', { p_session: b, p_order: visitId, p_method: 'wave' })));
  await s.mailer.flush();
  const paid = (await s.admin.query('select status, pay_method, paid_at from orders where id = $1', [visitId])).rows[0];
  check('entrées payées par Wave', paid.status === 'paid' && paid.pay_method === 'wave' && paid.paid_at);
  check('reçu envoyé une seule fois au visiteur', about(visit.code) === 'awa@example.com', about(visit.code));
  check('texte du client neutralisé dans le mail', sink.mails.filter((m) => m.raw.includes(visit.code)).every((m) => !m.raw.split('text/html')[1].includes('<b>Awa')));
  check('aucun mail en double', sink.mails.length === 4, sink.mails.length);
  await admin('resend', { id });
  check('renvoi à la demande', sink.mails.length === 6, sink.mails.length);

  // gestion
  await admin('status', { id, status: 'cancelled' });
  check('annuler libère les emplacements', (await free('H-120')) && (await free('ME-20')));
  await hold(b, ['H-120']);
  check('rétablir est refusé si un emplacement est repris', (await admin('status', { id, status: 'confirmed' })).status === 400 && (await free('ME-20')));
  await s.rpc('release_stands', { p_session: b, p_ids: ['H-120'] });
  await admin('status', { id, status: 'confirmed' });
  check('rétablir reprend les emplacements', !(await free('H-120')) && !(await free('ME-20')));
  await s.mailer.flush();
  const token = (await s.admin.query('select pay_token from orders where id = $1', [id])).rows[0].pay_token;
  check('confirmé : lien de paiement envoyé à l’exposant', token?.length === 64 && sink.mails.some((m) => m.to === 'awa@example.com' && m.raw.replace(/=\r?\n/g, '').includes(token)));
  check('lien inconnu refusé', (await s.rpc('payment_info', { p_token: 'x'.repeat(64) })) === null);
  const info = await s.rpc('payment_info', { p_token: token });
  check('le lien montre la réservation et le montant', info.code === twice[0].code && info.amount === total && info.stands.length === 2);
  await refused('moyen inconnu refusé', s.rpc('declare_payment', { p_token: token, p_method: 'orange' }), 'invalid_request');
  check('l’exposant choisit le virement', (await s.rpc('declare_payment', { p_token: token, p_method: 'virement' })).method === 'virement');
  d = await admin('data');
  check('le choix apparaît dans l’espace admin', d.orders.find((o) => o.id === id).payDeclaredAt && d.orders.find((o) => o.id === id).events.some((e) => e.action === 'declared:virement'));
  // billets joints : pages du PDF reçu par le client
  const pdfOf = (to, code) => {
    const m = sink.mails.find((x) => x.to === to && x.raw.includes(code) && x.raw.includes('application/pdf'));
    if (!m) return null;
    const part = m.raw.split('application/pdf')[1];
    const b64 = part.split(/\r?\n\r?\n/)[1].split(/\r?\n--/)[0].replace(/\s/g, '');
    const pdf = Buffer.from(b64, 'base64').toString('latin1');
    return { pages: (pdf.match(/\/Type \/Page\b/g) ?? []).length, pdf: pdf.startsWith('%PDF') };
  };
  const ticketsOf = async (oid) => (await s.admin.query('select code, kind, type, day from tickets where order_id = $1 order by seq', [oid])).rows;
  // paiements : acompte puis solde
  const sent = (code, word) => sink.mails.filter((m) => m.raw.includes(code) && m.raw.includes(word)).map((m) => m.to).sort().join();
  check('paiement plus élevé que le montant refusé', (await admin('pay', { id, amount: total + 1, method: 'virement' })).status === 400);
  const part = Math.round(total / 4);
  const dep = await admin('pay', { id, amount: part, method: 'virement', at: new Date(Date.now() - 3600e3).toISOString() });
  let row = (await s.admin.query('select status, release_at, paid_at from orders where id = $1', [id])).rows[0];
  check('acompte : état « Acompte », délai de déblocage arrêté', dep.status === 'deposit' && row.status === 'deposit' && row.release_at === null && !row.paid_at, JSON.stringify(row));
  await s.mailer.flush();
  check('acompte : mails au client et au superadmin, avec le reste à solder', sent(twice[0].code, 'Reste à solder') === 'admin@example.com,awa@example.com', sent(twice[0].code, 'Reste à solder'));
  check('le lien montre ce qui reste à payer', (await s.rpc('payment_info', { p_token: token })).paidSum === part);
  check('un client qui a payé ne revient pas à « Contacté »', (await admin('status', { id, status: 'contacted' })).status === 400);
  check('ni à « Annulé » : il se désiste', (await admin('status', { id, status: 'cancelled' })).status === 400);
  const bal = await admin('pay', { id, amount: total - part, method: 'cheque' });
  row = (await s.admin.query('select status, paid_at from orders where id = $1', [id])).rows[0];
  check('solde : état « Soldé »', bal.status === 'paid' && row.status === 'paid' && row.paid_at && (await s.rpc('payment_info', { p_token: token })).status === 'paid');
  await s.mailer.flush();
  check('solde : mails au client et au superadmin', sent(twice[0].code, 'sold') && sent(twice[0].code, 'Chèque') === 'admin@example.com,awa@example.com', sent(twice[0].code, 'Chèque'));
  check('rien de plus à payer', (await admin('pay', { id, amount: 1, method: 'cheque' })).status === 400);
  const area = Number((await s.admin.query('select sum(s.area) a from order_stands os join stands s on s.id = os.stand_id where os.order_id = $1', [id])).rows[0].a);
  const all = await ticketsOf(id);
  check(`soldé : plus de badge exposant anonyme pour ${area} m² (l'équipe se déclare par le formulaire)`, all.length === 0, JSON.stringify(all));
  // les badges anonymes déjà émis restent valides : issue_tickets ne touche pas à ceux qui existent
  await s.admin.query(`insert into tickets (code, order_id, kind, type, day, seq) values ('SARA-OLD0-OLD0-OLD0', $1, 'exhibitor', 'exposant', null, 99)`, [id]);
  check('badge exposant déjà émis : conservé', (await s.admin.query('select code, kind from issue_tickets($1)', [id])).rows.some((t) => t.code === 'SARA-OLD0-OLD0-OLD0' && t.kind === 'exhibitor'));
  await s.admin.query(`delete from tickets where code = 'SARA-OLD0-OLD0-OLD0'`);
  const badgePdf = pdfOf('awa@example.com', twice[0].code);
  check('soldé : aucun PDF de badge anonyme joint au mail du client', badgePdf === null, JSON.stringify(badgePdf));
  check('soldé : pas de billets dans les mails du superadmin', !sink.mails.some((m) => m.to === 'admin@example.com' && m.raw.includes(twice[0].code) && m.raw.includes('application/pdf')));
  check('acompte : aucun badge avant le solde', !sink.mails.some((m) => m.raw.includes(twice[0].code) && m.raw.includes('Reste à solder') && m.raw.includes('application/pdf')));
  // délai de déblocage dépassé
  const [e1, eid] = [uuid(), uuid()];
  await hold(e1, ['A03']);
  await order(e1, ['A03'], [], await price('A03'), eid);
  check('réservation : délai de déblocage de 7 jours', Math.abs((await s.admin.query('select release_at from orders where id = $1', [eid])).rows[0].release_at - Date.now() - 7 * 864e5) < 120e3);
  await s.admin.query(`update orders set release_at = now() - interval '1 second' where id = $1`, [eid]);
  check('délai dépassé : emplacement remis en vente', (await free('A03')) && (await s.admin.query('select status from orders where id = $1', [eid])).rows[0].status === 'expired');

  // équipe : un commercial, ses emplacements, rien d'autre
  check('identifiant invalide refusé', (await admin('createUser', { id: 'A B', name: 'X' })).status === 400);
  const user = await admin('createUser', { id: 'aya.kouassi', name: 'Aya Kouassi', stands: ['A01', 'A02', 'H-120'] });
  check('commercial créé avec un mot de passe provisoire', user.status === 200 && /^[a-z2-9]{4}-[a-z2-9]{4}-[a-z2-9]{4}$/.test(user.password), JSON.stringify(user));
  check('identifiant unique', (await admin('createUser', { id: 'aya.kouassi', name: 'Aya' })).status === 400);
  const direct = await admin('directSale', { stands: ['EN-01', 'EN-02'], buyer: { company: 'Agro Engins', last: 'Yao', email: 'yao@example.com', tel: '+2250700000001' }, paid: false });
  const dRow = (await s.admin.query(`select status, channel, created_by, pay_token from orders where code = $1`, [direct.code])).rows[0];
  check('hors vente : vendue directement par le superadmin', dRow?.channel === 'direct' && dRow.status === 'confirmed' && dRow.created_by === 'adminsara' && dRow.pay_token);
  check('hors vente : emplacement déjà pris refusé', (await admin('directSale', { stands: ['EN-01'], buyer: { company: 'X', last: 'Y', email: 'y@example.com', tel: '+2250700000002' } })).status === 400);
  const superCookie = cookie;
  cookie = '';
  check('commercial : mot de passe provisoire', (await admin('login', { id: 'aya.kouassi', password: user.password })).temporary === true);
  check('rien avant d’avoir changé son mot de passe', (await admin('data')).status === 403);
  check('nouveau mot de passe enregistré', (await admin('password', { current: user.password, password: 'aya-secret-2027' })).status === 200);
  d = await admin('data');
  check('le commercial ne voit que ses emplacements', d.me.role === 'user' && d.stands.length === 3 && !d.accounts);
  check('et les réservations qui les contiennent', d.orders.length === 1 && d.orders[0].id === id);
  for (const a2 of ['createUser', 'assign', 'resetPassword', 'directSale', 'block', 'catalog', 'mail', 'payment']) check(`réservé au superadmin : ${a2}`, (await admin(a2, {})).status === 403);
  check('réservation d’un autre espace refusée', (await admin('status', { id: visitId, status: 'contacted' })).status === 404);
  check('il traite les siennes', (await admin('note', { id, note: 'Rappeler lundi' })).status === 200);
  // suivi commercial : réservation dans son espace, alerte, mails, acompte, désistement, remboursement
  check('téléphone du commercial mal écrit refusé', (await admin('profile', { email: 'aya@example.com', phone: '0700' })).status === 400);
  check('il enregistre ses coordonnées', (await admin('profile', { email: 'aya@example.com', phone: '+2250700000009' })).status === 200);
  const [c, cid] = [uuid(), uuid()];
  await hold(c, ['A02']);
  const booked = await order(c, ['A02'], [], await price('A02'), cid, { ...buyer, first: 'Koffi', email: 'koffi@example.com', species: '' });
  await s.mailer.flush();
  check('réservation : mails au client, au commercial et au superadmin', about(booked.code) === 'admin@example.com,aya@example.com,koffi@example.com', about(booked.code));
  check('le client reçoit les coordonnées de son commercial', sink.mails.some((m) => m.to === 'koffi@example.com' && m.raw.includes(booked.code) && m.raw.includes('+2250700000009') && m.raw.includes('aya@example.com')));
  d = await admin('data');
  check('la réservation et son alerte arrivent chez le commercial', d.orders.some((o) => o.id === cid) && d.notifications.some((n) => n.order === cid && n.kind === 'booked' && !n.readAt));
  await admin('seen', {});
  check('alertes marquées lues', (await admin('data')).notifications.every((n) => n.readAt));
  check('paiement daté dans le futur refusé', (await admin('pay', { id: cid, amount: 1000, method: 'orange', at: '2099-01-01T00:00:00Z' })).status === 400);
  check('acompte enregistré par le commercial', (await admin('pay', { id: cid, amount: 1000, method: 'orange' })).status === 'deposit');
  check('désistement après acompte', (await admin('status', { id: cid, status: 'withdrawn' })).status === 200);
  const w = (await s.admin.query('select status, refund from orders where id = $1', [cid])).rows[0];
  check('désisté : emplacement remis en vente, remboursement en cours', w.status === 'withdrawn' && w.refund === 'pending' && (await free('A02')), JSON.stringify(w));
  await s.mailer.flush();
  check('désistement : mails au client, au commercial et au superadmin', sent(booked.code, 'sist') === 'admin@example.com,aya@example.com,koffi@example.com', sent(booked.code, 'sist'));
  check('remboursé', (await admin('refund', { id: cid, refund: 'done' })).status === 200 && (await s.admin.query('select refund from orders where id = $1', [cid])).rows[0].refund === 'done');
  check('pas de remboursement sans paiement', (await admin('refund', { id, refund: 'done' })).status === 400);
  await admin('forgot', { id: 'aya.kouassi' });
  const ayaCookie = cookie;
  cookie = superCookie;
  check('oubli : la demande arrive au superadmin', (await admin('data')).accounts.find((x) => x.id === 'aya.kouassi').resetRequested);
  const reset = await admin('resetPassword', { id: 'aya.kouassi' });
  check('le superadmin donne un nouveau mot de passe provisoire', reset.status === 200 && reset.password !== user.password);
  cookie = ayaCookie;
  check('les sessions du commercial sont fermées', (await admin('data')).status === 401);
  cookie = superCookie;
  await admin('setActive', { id: 'aya.kouassi', active: false });
  cookie = '';
  check('commercial désactivé : connexion refusée', (await admin('login', { id: 'aya.kouassi', password: reset.password })).status === 403);
  cookie = superCookie;
  await admin('block', { id: 'H-130', blocked: true });
  await refused('emplacement retiré de la vente', hold(a, ['H-130']), 'stand_unavailable');
  await admin('block', { id: 'H-130', blocked: false });
  check('emplacement remis en vente', (await hold(a, ['H-130'])).ids.includes('H-130'));
  check('un emplacement réservé ne se retire pas', (await admin('block', { id: 'H-120', blocked: true })).status === 400);
  const { catalog } = await admin('data');
  const before = await price('H-130');
  const rates = Object.fromEntries(Object.entries(catalog.rates).map(([k, v]) => [k, v * 2]));
  check('tarifs enregistrés', (await admin('catalog', { rates, tickets: catalog.tickets, startDate: '2027-01-15', provisional: false })).status === 200);
  const now = await s.rpc('catalog');
  check('le site reçoit les nouveaux tarifs et dates', (await price('H-130')) === before * 2 && now.startDate === '2027-01-15' && now.provisional === false);
  d = await admin('data');
  check('les réservations reçues gardent leur montant', d.orders.find((o) => o.id === id).amount === total);
  await refused('ancien prix refusé', order(a, ['H-130'], [], before), 'price_changed');
  // seconde session du superadmin, gardée pour le contrôle des entrées (la connexion va être suspendue)
  const kept = cookie;
  cookie = '';
  await admin('login', { id: 'adminsara', password: 'sara2027' });
  const gateCookie = cookie;
  cookie = kept;
  await admin('logout');
  check('déconnexion', (await admin('data')).status === 401);
  for (let i = 0; i < 5; i++) await admin('login', { id: 'adminsara', password: 'faux' });
  check('5 erreurs : connexion suspendue', (await admin('login', { id: 'adminsara', password: 'sara2027' })).status === 429);

  // ---------- paiement en ligne CinetPay, avec un faux CinetPay sur cet ordinateur ----------
  const cp = async (action, body = {}) => {
    const r = await fetch(`${s.url}/functions/v1/cinetpay/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
    const j = await r.json();
    if (!r.ok) throw new Error(j.message);
    return j;
  };
  const gateway = async (url, r) => (await fetch(`${url}?r=${r}`, { redirect: 'manual' })).headers.get('location');
  const statusOf = async (oid) => (await s.admin.query('select status from orders where id = $1', [oid])).rows[0].status;
  check('CinetPay : paiement en ligne disponible', (await cp('config')).enabled === true);
  const [v2, v2id] = [uuid(), uuid()];
  const v2o = await order(v2, [], [{ day: 1, type: 'adulte', qty: 2 }], (await s.rpc('catalog')).tickets.adulte * 2, v2id, { ...buyer, email: 'cinet@example.com' });
  await refused('CinetPay : commande d’un autre refusée', cp('start', { session: a, order: v2id, method: 'orange' }), 'order_not_found');
  await refused('CinetPay : moyen inconnu refusé', cp('start', { session: v2, order: v2id, method: 'bitcoin' }), 'invalid_request');
  const st = await cp('start', { session: v2, order: v2id, method: 'orange' });
  const sent1 = fake.payments.get(st.id)?.body;
  const amount2 = (await s.admin.query('select amount from orders where id = $1', [v2id])).rows[0].amount;
  check('CinetPay : paiement créé par le serveur, montant lu dans la base', st.url?.startsWith(fake.url) && sent1.amount === amount2 && sent1.currency === 'XOF' && sent1.payment_method === 'OM_CI', JSON.stringify(sent1));
  check('CinetPay : adresses de retour de 120 caractères au plus', ['success_url', 'failed_url', 'notify_url'].every((k) => sent1[k].length <= 120));
  check('CinetPay : ni clé ni jeton envoyés au navigateur', Object.keys(st).sort().join() === 'id,url');
  check('CinetPay : rien n’est payé avant la confirmation', (await cp('check', { id: st.id })).status === 'pending' && (await statusOf(v2id)) !== 'paid');
  await refused('CinetPay : notification au mauvais jeton refusée', cp('notify', { merchant_transaction_id: st.id, notify_token: 'faux', transaction_id: 'x' }), 'forbidden');
  check('CinetPay : toujours pas payé après une fausse notification', (await statusOf(v2id)) !== 'paid');
  const back1 = await gateway(st.url, 'ok');
  check('CinetPay : le client revient sur le site', back1 === `http://localhost:5176/?cinetpay=${st.id}`, back1);
  check('CinetPay : notification acceptée', fake.notices.at(-1)?.status === 200, JSON.stringify(fake.notices.at(-1)));
  const done1 = await cp('check', { id: st.id });
  const payCount = async (oid) => (await s.admin.query('select count(*)::int n from payments where order_id = $1', [oid])).rows[0].n;
  check('CinetPay : entrées payées, une seule fois', done1.status === 'paid' && done1.code === v2o.code && (await statusOf(v2id)) === 'paid' && (await payCount(v2id)) === 1, JSON.stringify(done1));
  check('CinetPay : le jeton de notification ne sort pas', !('notify' in done1));
  await s.mailer.flush();
  check('CinetPay : reçu des entrées envoyé', sink.mails.some((m) => m.to === 'cinet@example.com' && m.raw.includes(v2o.code)));
  const qty = (await s.admin.query('select sum(qty)::int n from order_entries where order_id = $1', [v2id])).rows[0].n;
  const vt = await ticketsOf(v2id);
  check(`entrées payées : ${qty} billets, un par personne`, vt.length === qty && vt.every((t) => t.kind === 'visitor' && t.day >= 1), JSON.stringify(vt));
  check('billets : codes uniques et non devinables', new Set(vt.map((t) => t.code)).size === vt.length && vt.every((t) => /^SARA-[0-9A-F]{4}-[0-9A-F]{4}-[0-9A-F]{4}$/.test(t.code)));
  const vPdf = pdfOf('cinet@example.com', v2o.code);
  check('billets : PDF joint au mail, une page par billet', vPdf?.pdf && vPdf.pages === qty, JSON.stringify(vPdf));
  check('billets : mêmes codes si le mail repart', JSON.stringify((await s.admin.query('select code from issue_tickets($1)', [v2id])).rows.map((r) => r.code)) === JSON.stringify(vt.map((t) => t.code)));
  // contrôle à l'entrée (dates du salon non fixées : tous les jours acceptés)
  cookie = gateCookie;
  await s.admin.query('update settings set start_date = null');
  check('contrôle : poste obligatoire', (await admin('scan', { code: vt[0].code })).message === 'Choisissez votre poste.');
  const first = await admin('scan', { code: vt[0].code, checkpoint: 'main' });
  check('contrôle : premier passage accepté', first.result === 'ok' && first.order.code === v2o.code && first.stats.today >= 1, JSON.stringify(first));
  const again2 = await admin('scan', { code: vt[0].code.toLowerCase().replace(/-/g, ''), checkpoint: 'main' });
  check('contrôle : second passage refusé, même saisi sans tirets', again2.result === 'used' && again2.usedBy === 'Superadmin' && again2.usedAt, JSON.stringify(again2));
  check('contrôle : code inventé inconnu', (await admin('scan', { code: 'SARA-0000-0000-0000', checkpoint: 'main' })).result === 'unknown' && (await admin('scan', { code: 'n’importe quoi', checkpoint: 'main' })).result === 'unknown');
  check('contrôle : annulation d’un passage par le superadmin', (await admin('unscan', { code: vt[0].code })).stats && (await admin('scan', { code: vt[0].code, checkpoint: 'main' })).result === 'ok');
  await s.admin.query(`update settings set start_date = (now() at time zone 'Africa/Abidjan')::date - (select day from tickets where code = $1) - 1`, [vt[1].code]);
  const wd = await admin('scan', { code: vt[1].code, checkpoint: 'main' });
  check('contrôle : billet d’un jour passé refusé', wd.result === 'expired' && wd.label === 'BILLET EXPIRÉ' && wd.tone === 'red', JSON.stringify(wd));
  await s.admin.query('update settings set start_date = null');
  {
    const en = await admin('entries', { q: v2o.code });
    check('contrôle : passages listés dans l’espace admin', en.passages.some((t) => t.code === vt[0].code && t.usedBy === 'Superadmin' && t.order === v2o.code) && en.visitorsIn >= 1, JSON.stringify(en.passages[0]));
    check('contrôle : billet retrouvé par la réservation', en.found?.length === vt.length && en.found.some((t) => t.code === vt[1].code && !t.usedAt));
    check('contrôle : billets visiteurs comptés par jour', en.days.some((d) => d.issued >= 1));
    const hall = await admin('scan', { code: vt[0].code, checkpoint: 'hall' });
    check('contrôle Espaces : billet passé à l’entrée → orange', hall.tone === 'orange' && hall.label === 'DÉJÀ SCANNÉ' && hall.checkpoint.id === 'hall', JSON.stringify(hall).slice(0, 200));
    const cps = rows(await admin('checkpoints'));
    check('postes actifs : entrée et 8 espaces', cps.length === 9 && cps[0].id === 'main' && cps.filter((c) => c.kind === 'space').some((c) => c.id === 'hall' && c.name), JSON.stringify(cps));
    const link = await admin('appLink');
    check('applis de contrôle : deux liens et QR codes', link.entree.url === `${SPACE}/controle-entree.html` && link.espaces.url === `${SPACE}/controle-espaces.html` && link.entree.qr.startsWith('data:image/png;base64,') && link.espaces.qr.startsWith('data:image/png;base64,'), JSON.stringify(link).slice(0, 200));
    // pages servies par Vite (non lancé ici) : on vérifie les fichiers de l'appli
    const { readFileSync, existsSync } = await import('node:fs');
    const pub = new URL('../admin/public/', import.meta.url);
    for (const app of ['controle-entree', 'controle-espaces']) {
      const mf = JSON.parse(readFileSync(new URL(`${app}.webmanifest`, pub), 'utf8'));
      check(`${app} : installable (manifeste, icônes, service worker)`, mf.start_url === `/${app}.html` && mf.id === `/${app}.html` && mf.icons.every((i) => existsSync(new URL(`.${i.src}`, pub))) && existsSync(new URL('controle-sw.js', pub)), JSON.stringify(mf.icons));
    }
  }
  check('contrôle : réservé à l’équipe connectée', (await fetch(`${SPACE}/api/scan`, { method: 'POST', headers: { Origin: SPACE }, body: JSON.stringify({ code: vt[1].code }) })).status === 401);
  await refused('CinetPay : commande déjà payée', cp('start', { session: v2, order: v2id, method: 'wave' }), 'already_paid');
  const [v3, v3id] = [uuid(), uuid()];
  await order(v3, [], [{ day: 1, type: 'adulte', qty: 1 }], amount2 / 2, v3id);
  const st3 = await cp('start', { session: v3, order: v3id, method: 'card' });
  check('CinetPay : carte, CinetPay propose ses moyens', !('payment_method' in fake.payments.get(st3.id).body));
  check('CinetPay : paiement refusé, retour sur le site', (await gateway(st3.url, 'ko')) === `http://localhost:5176/?cinetpay=${st3.id}`);
  check('CinetPay : refus enregistré, commande non payée', (await cp('check', { id: st3.id })).status === 'failed' && (await statusOf(v3id)) !== 'paid' && (await payCount(v3id)) === 0);
  check('billets : aucun pour une commande non payée', (await s.admin.query('select count(*)::int n from issue_tickets($1)', [v3id])).rows[0].n === 0);
  await refused('CinetPay : référence inventée refusée', cp('check', { id: 'SARA' + '0'.repeat(20) }), 'order_not_found');
  // chaque moyen du site ouvre la page CinetPay ; un moyen refusé par CinetPay ne bloque pas le paiement
  const ops = { orange: 'OM_CI', wave: undefined, mtn: 'MTN_CI', moov: 'MOOV_CI', card: undefined };
  for (const [m, code] of Object.entries(ops)) {
    const [vs, vid] = [uuid(), uuid()];
    await order(vs, [], [{ day: 1, type: 'adulte', qty: 1 }], amount2 / 2, vid);
    const t = await cp('start', { session: vs, order: vid, method: m });
    const sentM = fake.payments.get(t.id)?.body;
    const want = code; // Wave et carte : page CinetPay avec tous les moyens
    check(`CinetPay : ${m} ouvre la page de paiement`, t.url?.startsWith(fake.url) && sentM?.payment_method === want, JSON.stringify(sentM?.payment_method));
    if (m === 'mtn') {
      fake.set(t.id, 'SUCCESS'); // payé chez CinetPay, mais ni notification ni retour sur le site
      check('CinetPay : paiement sans retour du client, rattrapé par la vérification', (await cp('check', { id: t.id })).status === 'paid' && (await statusOf(vid)) === 'paid');
    }
  }
  // exposants : Mobile Money PI-SPI, jamais CinetPay
  const ex = (await s.admin.query('select id, pay_token from orders where code = $1', [direct.code])).rows[0];
  await refused('CinetPay : refusé aux exposants', cp('start', { token: ex.pay_token, amount: 5000 }), 'payment_unavailable');
  check('CinetPay : aucun paiement d’exposant créé', (await s.admin.query(`select count(*)::int n from cinet_payments where kind = 'stand'`)).rows[0].n === 0);
  check('CinetPay : annoncé pour les visiteurs seulement', (await cp('config')).exhibitors === false);
  // sans compte CinetPay : entrées en mode test, exposants sans paiement en ligne
  const sim = createPaymentHandler({ rpc: s.service, cinetpay: null, siteUrl: '' });
  const [v4, v4id] = [uuid(), uuid()];
  await order(v4, [], [{ day: 1, type: 'adulte', qty: 1 }], amount2 / 2, v4id);
  check('sans CinetPay : entrées payées en mode test', (await sim('start', { session: v4, order: v4id, method: 'wave' })).done === true && (await statusOf(v4id)) === 'paid');
  check('sans CinetPay : rien à configurer côté site', (await sim('config')).enabled === false);

  // ---------- équipes et postes ----------
  check('postes : entrée principale et 8 espaces', (await s.admin.query(`select count(*) filter (where kind = 'space')::int sp, count(*) filter (where id = 'main' and kind = 'main')::int mn from checkpoints`)).rows[0].sp === 8
    && (await s.admin.query(`select 1 from checkpoints where id = 'main' and kind = 'main'`)).rowCount === 1);
  check('postes : noms et ordre de départ', (await s.admin.query(`select string_agg(name, '|' order by position) n from checkpoints`)).rows[0].n
    === 'Entrée principale|Hall International|Agrofournitures|Produits & Nature|Parc à bétail|Filières élevage|Expo Engins|SARA Village|SARA Market');
  const stand9 = (await s.admin.query(`select id from stands where area <= 9 and order_id is null and not blocked and id not in (select stand_id from holds) limit 1`)).rows[0].id;
  const [tm, tmid] = [uuid(), uuid()];
  await hold(tm, [stand9]);
  await order(tm, [stand9], [], await price(stand9), tmid);
  const tok = (await s.admin.query('select team_token, extra_badges, team_at from orders where id = $1', [tmid])).rows[0];
  check('team_token rempli, au moins 32 caractères', typeof tok.team_token === 'string' && tok.team_token.length >= 32 && tok.extra_badges === 0 && tok.team_at === null, JSON.stringify(tok));
  check('team_token unique entre réservations', (await s.admin.query('select count(distinct team_token)::int d, count(team_token)::int n from orders')).rows.every((r) => r.d === r.n && r.n >= 2));
  check('entrées seules : pas de team_token', (await s.admin.query('select team_token from orders where id = $1', [visitId])).rows[0].team_token === null);
  check('team_quota : 2 pour 9 m² ou moins', (await s.admin.query('select team_quota($1) q', [tmid])).rows[0].q === 2);
  await s.admin.query('update orders set extra_badges = 3 where id = $1', [tmid]);
  check('team_quota : 2 + badges supplémentaires', (await s.admin.query('select team_quota($1) q', [tmid])).rows[0].q === 5);
  check('team_quota : 0 sans stand', (await s.admin.query('select team_quota($1) q', [visitId])).rows[0].q === 0);
  const code1 = (await s.admin.query('select badge_code() c')).rows[0].c;
  check('badge_code : 16 caractères base32 sans I, O, 0, 1', /^[A-HJ-NP-Z2-9]{16}$/.test(code1) && code1 !== (await s.admin.query('select badge_code() c')).rows[0].c, code1);
  const member = async (oid, code = null) => s.admin.query(
    `insert into team_members (order_id, last_name, first_name, phone, role, photo, badge_code) values ($1, 'Kone', 'Ali', '+2250700000010', 'Éleveur', 'x'::bytea, coalesce($2, badge_code())) returning id`, [oid, code]);
  const mem = (await member(tmid)).rows[0].id;
  await s.admin.query(`insert into scans (checkpoint, member_id, result) values ('main', $1, 'ok')`, [mem]);
  await s.admin.query(`update orders set status = 'cancelled' where id = $1`, [tmid]);
  check('annulée : les membres de l’équipe disparaissent, leurs passages aussi', (await s.admin.query('select 1 from team_members where order_id = $1', [tmid])).rowCount === 0
    && (await s.admin.query('select 1 from scans where member_id = $1', [mem])).rowCount === 0);
  for (const st of ['withdrawn', 'expired']) {
    await s.admin.query(`update orders set status = 'confirmed' where id = $1`, [tmid]);
    await member(tmid);
    await s.admin.query(`update orders set status = $2 where id = $1`, [tmid, st]);
    check(`passage en « ${st} » : équipe effacée`, (await s.admin.query('select 1 from team_members where order_id = $1', [tmid])).rowCount === 0);
  }
  await s.admin.query(`update orders set status = 'confirmed' where id = $1`, [tmid]);
  await member(tmid);
  await s.admin.query('update orders set phone = phone where id = $1', [tmid]);
  check('autre changement : équipe conservée', (await s.admin.query('select 1 from team_members where order_id = $1', [tmid])).rowCount === 1);
  check('code de badge unique', (await member(tmid, 'ABCDEFGHJKLMNPQR')).rowCount === 1 && /unique/.test(await err(member(tmid, 'ABCDEFGHJKLMNPQR'))));
  const dsale = await admin('directSale', { stands: ['EN-03'], buyer: { company: 'Agro Engins', last: 'Yao', email: 'yao2@example.com', tel: '+2250700000001' }, paid: false });
  check('vente directe : team_token rempli', (await s.admin.query('select length(team_token) n from orders where code = $1', [dsale.code])).rows[0].n >= 32);
  check('mail « badges » accepté', (await s.admin.query(`insert into mails (order_id, kind) values ($1, 'badges') returning id`, [tmid])).rowCount === 1);


  // ---------- contrôle : billets et badges, entrée principale et espaces ----------
  {
    const scan = async (code, cp = 'main', manual = false) => (await s.admin.query('select scan($1, $2, $3, $4) r', [code, cp, 'adminsara', manual])).rows[0].r;
    const day0 = async (d) => s.admin.query(`update settings set start_date = (now() at time zone 'Africa/Abidjan')::date - $1::int + 1`, [d]);
    const fresh = async (code) => { await s.admin.query('update tickets set used_at = null, used_by = null where code = $1', [code]); await s.admin.query('delete from scans where ticket_code = $1', [code]); };
    const vis = await ticketsOf(v2id);
    const [t0, t1] = vis;
    await fresh(t0.code);
    await day0(t0.day);
    const v = (r, result, tone, label) => r.result === result && r.tone === tone && r.label === label;
    let r = await scan(t0.code, 'hall');
    check('billet, espace avant l’entrée : rouge « PAS ENCORE CONTRÔLÉ À L’ENTRÉE »', v(r, 'not_checked', 'red', "PAS ENCORE CONTRÔLÉ À L'ENTRÉE"), JSON.stringify(r));
    r = await scan(t0.code);
    check('billet, entrée principale : vert « BILLET RECONNU »', v(r, 'ok', 'green', 'BILLET RECONNU') && r.kind === 'visitor' && r.checkpoint.kind === 'main', JSON.stringify(r));
    check('billet reconnu : acheteur, commande, « billet N sur M »', r.order.code === v2o.code && r.order.email === 'cinet@example.com' && r.order.first && r.order.createdAt && r.ticket.seq >= 1 && r.ticket.count === vis.length && r.ticket.type && r.ticket.day === t0.day, JSON.stringify(r));
    r = await scan(t0.code);
    check('billet, second passage à l’entrée : rouge « DÉJÀ UTILISÉ », heure et agent', v(r, 'used', 'red', 'DÉJÀ UTILISÉ') && r.usedAt && r.usedBy === 'Superadmin', JSON.stringify(r));
    r = await scan(t0.code, 'hall');
    check('billet, espace après l’entrée : orange « DÉJÀ SCANNÉ » et passages', v(r, 'seen', 'orange', 'DÉJÀ SCANNÉ') && r.passages.length === 4 && r.passages[0].checkpoint === 'Hall International' && r.passages[0].agent === 'Superadmin', JSON.stringify(r.passages));
    await day0(t0.day + 1);
    check('billet d’un jour passé : rouge « BILLET EXPIRÉ », entrée et espaces', v(await scan(t0.code), 'expired', 'red', 'BILLET EXPIRÉ') && v(await scan(t0.code, 'agro'), 'expired', 'red', 'BILLET EXPIRÉ'));
    await day0(t0.day - 1);
    check('billet d’un jour à venir : rouge « PAS VALABLE AUJOURD’HUI »', v(await scan(t0.code), 'not_yet', 'red', "PAS VALABLE AUJOURD'HUI"));
    await day0(t0.day);
    await s.admin.query(`update orders set status = 'cancelled' where id = $1`, [v2id]);
    check('billet d’une commande annulée : rouge « BILLET ANNULÉ »', v(await scan(t1.code), 'void', 'red', 'BILLET ANNULÉ') && v(await scan(t1.code, 'hall'), 'void', 'red', 'BILLET ANNULÉ'));
    await s.admin.query(`update orders set status = 'paid' where id = $1`, [v2id]);
    const n0 = (await s.admin.query('select count(*)::int n from scans')).rows[0].n;
    check('code inconnu : rouge « BILLET INCONNU »', v(await scan('SARA-0000-0000-0000'), 'unknown', 'red', 'BILLET INCONNU') && v(await scan('n’importe quoi', 'hall'), 'unknown', 'red', 'BILLET INCONNU') && v(await scan('ABCDEFGHJKLMNPQZ'), 'unknown', 'red', 'BILLET INCONNU'));
    check('chaque scan est tracé, même un code inconnu', (await s.admin.query('select count(*)::int n from scans')).rows[0].n === n0 + 3);
    await refused('poste inconnu refusé', scan(t1.code, 'cuisine'), 'bad_checkpoint');
    // deux agents scannent le même billet au même instant
    await fresh(t1.code);
    const race = await Promise.all(Array.from({ length: 10 }, () => scan(t1.code)));
    check('scan simultané : un seul vert', race.filter((x) => x.result === 'ok').length === 1 && race.filter((x) => x.result === 'used').length === 9, race.map((x) => x.result).join());
    // dates du salon pas encore fixées : aucun refus pour une question de jour
    await s.admin.query('update settings set start_date = null');
    await fresh(t1.code);
    await s.admin.query('update tickets set day = (select days from settings) where code = $1', [t1.code]);
    check('sans date de salon : pas de refus de jour', (await scan(t1.code)).result === 'ok');
    // annulation d'un passage par le superadmin
    check('annulation : le billet repasse', (await s.admin.query('select scan_cancel($1, $2) ok', [t1.code, 'adminsara'])).rows[0].ok === true && (await scan(t1.code)).result === 'ok');
    check('annulation tracée, rien d’effacé', (await s.admin.query(`select count(*) filter (where result = 'cancelled')::int c, count(*) filter (where cancelled_at is not null)::int x from scans where ticket_code = $1`, [t1.code])).rows.every((x) => x.c === 1 && x.x === 1));
    check('annulation sans passage : refusée', (await s.admin.query('select scan_cancel($1, $2) ok', ['SARA-0000-0000-0000', 'adminsara'])).rows[0].ok === false);

    // badges nominatifs (réservation soldée « id »)
    const badge = async (code) => (await s.admin.query(`insert into team_members (order_id, last_name, first_name, phone, role, photo, badge_code)
      values ($1, 'Konan', 'Awa', '+2250700000020', 'Commerciale', '\xffd8ffd9'::bytea, $2) returning id`, [id, code])).rows[0].id;
    const B = 'BADGEAAAAAAAAAAA';
    const mid = await badge(B);
    r = await scan(B, 'hall');
    check('badge, espace avant l’entrée : rouge « PAS ENCORE CONTRÔLÉ À L’ENTRÉE »', v(r, 'not_checked', 'red', "PAS ENCORE CONTRÔLÉ À L'ENTRÉE"), JSON.stringify(r));
    r = await scan(B.toLowerCase());
    check('badge, premier passage du jour : vert « BADGE RECONNU »', v(r, 'ok', 'green', 'BADGE RECONNU') && r.kind === 'exhibitor' && r.member.id === mid && r.member.last === 'Konan' && r.member.role === 'Commerciale', JSON.stringify(r));
    check('badge reconnu : réservation, entreprise, stands', r.order.code === twice[0].code && r.order.company && r.order.status === 'paid' && r.order.stands.length >= 1 && r.order.stands[0].sector !== undefined && r.order.stands[0].price > 0, JSON.stringify(r.order));
    check('badge, retour à l’entrée le même jour : orange « DÉJÀ SCANNÉ »', v(await scan(B), 'seen', 'orange', 'DÉJÀ SCANNÉ'));
    r = await scan(B, 'betail');
    check('badge, espace après l’entrée : orange « DÉJÀ SCANNÉ » et passages', v(r, 'seen', 'orange', 'DÉJÀ SCANNÉ') && r.passages.length === 4, JSON.stringify(r.passages));
    const days = (await s.admin.query('select days from settings')).rows[0].days;
    await day0(days + 1);
    check('badge après le dernier jour : rouge « BADGE EXPIRÉ »', v(await scan(B), 'expired', 'red', 'BADGE EXPIRÉ') && v(await scan(B, 'hall'), 'expired', 'red', 'BADGE EXPIRÉ'));
    await day0(0);
    check('badge avant le premier jour : rouge « PAS ENCORE VALABLE »', v(await scan(B), 'not_yet', 'red', 'PAS ENCORE VALABLE'));
    await day0(1);
    check('badge, le jour 1 : accepté (déjà passé aujourd’hui : orange)', v(await scan(B), 'seen', 'orange', 'DÉJÀ SCANNÉ'));
    await s.admin.query('update team_members set replaced_at = now() where id = $1', [mid]);
    check('badge remplacé : rouge « BADGE DÉSACTIVÉ »', v(await scan(B), 'replaced', 'red', 'BADGE DÉSACTIVÉ') && v(await scan(B, 'hall'), 'replaced', 'red', 'BADGE DÉSACTIVÉ'));
    // ancien badge anonyme : règles des badges, désactivé dès qu'une équipe est inscrite
    const OLD = 'SARA-0A0A-0A0A-0A0A';
    await s.admin.query(`insert into tickets (code, order_id, kind, type, day, seq) values ($1, $2, 'exhibitor', 'exposant', null, 98)`, [OLD, id]);
    check('badge anonyme et équipe inscrite : rouge « BADGE DÉSACTIVÉ »', (await badge('BADGEBBBBBBBBBBB')) && v(await scan(OLD), 'replaced', 'red', 'BADGE DÉSACTIVÉ'));
    await s.admin.query('delete from team_members where order_id = $1', [id]);
    check('badge anonyme sans équipe : vert puis orange le même jour', v(await scan(OLD), 'ok', 'green', 'BADGE RECONNU') && v(await scan(OLD), 'seen', 'orange', 'DÉJÀ SCANNÉ'));
    await s.admin.query(`update orders set status = 'withdrawn' where id = $1`, [id]);
    check('badge d’une réservation retirée : rouge « RÉSERVATION ANNULÉE »', v(await scan(OLD), 'void', 'red', 'RÉSERVATION ANNULÉE'));
    await s.admin.query(`update orders set status = 'paid' where id = $1`, [id]);
    await s.admin.query(`delete from tickets where code = $1`, [OLD]);
    // compteurs et parcours
    const C = 'BADGECCCCCCCCCCC';
    await badge(C);
    await scan(C);
    await scan(C, 'hall');
    await scan(C, 'hall', true);
    const st = (await s.admin.query('select scan_stats() s')).rows[0].s;
    check('compteurs : entrée principale seulement, espaces à part', st.today >= 2 && st.visitors >= 1 && st.exhibitors >= 1 && st.spaces.hall >= 2 && st.spaces.main === undefined, JSON.stringify(st));
    const j = (await s.admin.query('select journey($1) j', [C])).rows[0].j;
    check('parcours : 3 passages dans l’ordre', j.length === 1 && j[0].passages.length === 3 && j[0].passages[0].manual === true && j[0].passages[2].checkpoint === 'Entrée principale' && new Date(j[0].passages[0].at) >= new Date(j[0].passages[2].at), JSON.stringify(j));
    check('parcours : par n° de réservation et par nom', (await s.admin.query('select journey($1) j', [v2o.code])).rows[0].j.length === vis.length && (await s.admin.query('select journey($1) j', ['Konan'])).rows[0].j.length >= 1);
    await s.admin.query('delete from team_members where order_id = $1', [id]);
    await s.admin.query('update settings set start_date = null');
  }


  // ---------- formulaire d'équipe (réservation soldée « id ») ----------
  {
    const team = async (action, body, ip = '10.0.0.1') => {
      const res = await fetch(`http://localhost:5197/equipe/api/${action}`, { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': ip }, body: JSON.stringify(body) });
      return { status: res.status, ...(await res.json()) };
    };
    const jpeg = (n = 200) => `data:image/jpeg;base64,${Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(n), Buffer.from([0xff, 0xd9])]).toString('base64')}`;
    const person = (last, photo = jpeg()) => ({ last, first: 'Awa', phone: '+2250700000030', role: 'Commerciale', photo });
    const ord = (await s.admin.query('select code, team_token from orders where id = $1', [id])).rows[0];
    const quota = (await s.admin.query('select team_quota($1) q', [id])).rows[0].q;
    check('formulaire : mauvais jeton refusé (404)', (await team('open', { token: 'faux' })).status === 404);
    let info = await team('open', { token: ord.team_token });
    check('formulaire : la réservation se charge avec le jeton', info.status === 200 && info.order.code === ord.code && info.order.company && info.order.stands.length >= 1 && info.quota === quota && info.members.length === 0 && info.open === true, JSON.stringify(info));
    const f = await team('find', { order: ord.code.toLowerCase(), contact: ' AWA@example.com ' });
    check('formulaire : retrouvé par n° de réservation et e-mail', f.status === 200 && f.token === ord.team_token && f.info.order.code === ord.code, JSON.stringify(f));
    check('formulaire : retrouvé par n° et téléphone', (await team('find', { order: ord.code, contact: '+225 07 00 00 00 00' })).token === ord.team_token);
    check('formulaire : retrouvé avec le téléphone tapé « 07 00 00 00 00 »', (await team('find', { order: ord.code, contact: '07 00 00 00 00' }, '10.0.0.9')).token === ord.team_token);
    const tries = [];
    for (let i = 0; i < 6; i++) tries.push((await team('find', { order: ord.code, contact: 'autre@example.com' }, '10.0.0.9')).status);
    check('formulaire : 5 refus puis pause de 15 minutes', tries.slice(0, 5).every((x) => x === 404) && tries[5] === 429, tries.join());
    check('formulaire : la pause ne touche que cette adresse', (await team('find', { order: ord.code, contact: 'awa@example.com' }, '10.0.0.2')).status === 200);
    const over = await team('save', { token: ord.team_token, members: Array.from({ length: quota + 1 }, (_, i) => person(`Nom${i}`)), validate: false });
    check(`formulaire : ${quota + 1} membres pour ${quota} badges refusés`, over.status === 400 && over.message === `Vous avez droit à ${quota} badges.`, JSON.stringify(over));
    const png = await team('save', { token: ord.team_token, members: [person('Kone', 'data:image/png;base64,iVBORw0KGgo=')], validate: false });
    const big = await team('save', { token: ord.team_token, members: [person('Kone', jpeg(70000))], validate: false });
    check('formulaire : photo PNG ou trop lourde refusée', png.status === 400 && big.status === 400 && png.message === 'Photo illisible : reprenez-la avec le bouton Photo.' && big.message === png.message, JSON.stringify([png, big]));
    check('formulaire : membre incomplet refusé', (await team('save', { token: ord.team_token, members: [{ ...person('Kone'), phone: '0700' }], validate: false })).message === 'Nom, prénoms, téléphone (+225…) et fonction sont demandés pour chaque membre.');
    check('formulaire : valider une équipe vide refusé', (await team('save', { token: ord.team_token, members: [], validate: true })).message === 'Ajoutez au moins un membre.');
    const mailsBadges = async () => (await s.admin.query(`select count(*)::int n from mails where order_id = $1 and kind = 'badges'`, [id])).rows[0].n;
    const m0 = await mailsBadges();
    info = await team('save', { token: ord.team_token, members: [person('Kone'), person('Yao')], validate: true });
    const codes1 = (await s.admin.query('select id, badge_code from team_members where order_id = $1 and replaced_at is null order by last_name', [id])).rows;
    check('formulaire : équipe validée, 2 badges, mail des badges', info.status === 200 && info.teamAt && info.members.length === 2 && info.members[0].photo.startsWith('data:image/jpeg;base64,') && codes1.length === 2 && (await mailsBadges()) === m0 + 1, JSON.stringify(info).slice(0, 300));
    await s.mailer.flush();
    const badgeMail = sink.mails.find((x) => x.to === 'awa@example.com' && x.raw.includes(`SARA_2027_badges_${ord.code}.pdf`));
    check('mails : badges de l’équipe envoyés en PDF', badgeMail && badgeMail.raw.includes('application/pdf'), sink.mails.filter((x) => x.raw.includes(ord.code)).map((x) => x.raw.match(/Subject: .*/)?.[0]).join(' | '));
    check('mails : le mail de réservation porte le lien d’équipe', sink.mails.some((x) => x.to === 'awa@example.com' && x.raw.includes(ord.code) && x.raw.replace(/=\r?\n/g, '').includes(`/exposants/equipe?t=${ord.team_token}`)));
    check('mails : pas de lien d’équipe pour des entrées visiteurs', !sink.mails.some((x) => x.to === 'cinet@example.com' && x.raw.includes('/exposants/equipe')));
    const [kone, yao] = info.members.sort((a, b) => a.last.localeCompare(b.last));
    info = await team('save', { token: ord.team_token, members: [{ ...kone }, { ...yao, role: 'Directeur' }], validate: true });
    const after = (await s.admin.query('select id, last_name, role, badge_code, replaced_at from team_members where order_id = $1 order by created_at', [id])).rows;
    const active = after.filter((x) => !x.replaced_at);
    check('formulaire : 1 membre modifié sur 2 → nouveau badge pour lui seul', active.length === 2 && after.length === 3 && active.some((x) => x.id === kone.id && x.badge_code === codes1.find((c) => c.id === kone.id).badge_code)
      && active.some((x) => x.last_name === 'Yao' && x.role === 'Directeur' && x.badge_code !== codes1.find((c) => c.id === yao.id).badge_code)
      && after.find((x) => x.id === yao.id).replaced_at, JSON.stringify(after));
    check('formulaire : la modification renvoie les badges', (await mailsBadges()) === m0 + 2);
    // contrôle : recherche d'un exposant et passage à la main
    check('recherche d’exposant : 2 caractères au moins', (await admin('searchBadges', { q: 'a' })).status === 400);
    const company = info.order.company;
    const found = rows(await admin('searchBadges', { q: company.slice(0, 4) }));
    const fo = found.find((x) => x.code === ord.code);
    check('recherche d’exposant : équipe trouvée avec photos', fo && fo.members.length === 2 && fo.members.every((m) => m.photo.startsWith('data:image/jpeg;base64,') && m.id && m.last), JSON.stringify(found).slice(0, 300));
    const byName = rows(await admin('searchBadges', { q: 'Yao' }));
    check('recherche d’exposant : par nom de membre', byName.some((x) => x.code === ord.code));
    const konePass = await admin('manualPass', { member: kone.id, checkpoint: 'hall' });
    check('passage à la main : verdict et photo', konePass.tone && konePass.member?.id === kone.id && konePass.member.photo.startsWith('data:image/jpeg;base64,'), JSON.stringify(konePass).slice(0, 200));
    check('passage à la main : tracé manuel', (await s.admin.query('select manual from scans where member_id = $1 order by id desc limit 1', [kone.id])).rows[0]?.manual === true);
    const koneCode = (await s.admin.query('select badge_code from team_members where id = $1', [kone.id])).rows[0].badge_code;
    const koneScan = await admin('scan', { code: koneCode, checkpoint: 'main' });
    check('scan d’un badge : photo du membre', koneScan.member?.photo?.startsWith('data:image/jpeg;base64,') && koneScan.order.company === company, JSON.stringify(koneScan).slice(0, 200));
    await s.admin.query(`update orders set status = 'deposit' where id = $1`, [id]);
    const unp = await admin('scan', { code: koneCode, checkpoint: 'main' });
    check('badge : réservation non soldée refusée', unp.result === 'unpaid' && unp.tone === 'red' && unp.label === 'RÉSERVATION NON SOLDÉE', JSON.stringify(unp).slice(0, 160));
    check('recherche d’exposant : réservation non soldée absente', !rows(await admin('searchBadges', { q: company.slice(0, 4) })).some((x) => x.code === ord.code));
    check('passage à la main : réservation non soldée refusée', (await admin('manualPass', { member: kone.id, checkpoint: 'main' })).result === 'unpaid');
    await s.admin.query(`update orders set status = 'paid' where id = $1`, [id]);
    info = await team('save', { token: ord.team_token, members: [info.members.find((x) => x.last === 'Kone')], validate: true });
    check('formulaire : membre retiré → son badge est désactivé', (await s.admin.query('select count(*)::int n from team_members where order_id = $1 and replaced_at is null', [id])).rows[0].n === 1);
    await s.admin.query(`update orders set status = 'cancelled' where id = $1`, [id]);
    const closed = await team('save', { token: ord.team_token, members: [person('Kone')], validate: true });
    check('formulaire : réservation annulée → fermé', closed.status === 400 && closed.message === 'Ce formulaire est fermé : réservation retirée, expirée ou annulée.' && (await team('open', { token: ord.team_token })).open === false, JSON.stringify(closed));
    await s.admin.query(`update orders set status = 'paid' where id = $1`, [id]);
    await s.admin.query('update orders set extra_badges = 20 where id = $1', [id]);
    const many = Math.min(quota + 20, 26);
    const crowd = await team('save', { token: ord.team_token, members: Array.from({ length: many }, (_, k) => person(`Membre${String.fromCharCode(65 + k)}`, jpeg(59000))), validate: false });
    check(`formulaire : grande équipe (${many} membres avec photos) enregistrée`, crowd.status === 200, crowd.message);
    await s.admin.query('update orders set extra_badges = 0 where id = $1', [id]);
    await s.admin.query('delete from team_members where order_id = $1', [id]);
    await s.admin.query(`delete from mails where order_id = $1 and kind = 'badges'`, [id]);
    check('membres effacés : leurs passages restent tracés', (await s.admin.query('select count(*)::int n from scans where ticket_code = $1', [koneCode])).rows[0].n >= 2);
    // espace admin : équipe d'une réservation, lien d'équipe, badges en plus
    const mailsBooked = async () => (await s.admin.query(`select count(*)::int n from mails where order_id = $1 and kind = 'booked' and recipient = 'client'`, [id])).rows[0].n;
    const b0 = await mailsBooked();
    check('lien d’équipe renvoyé au client', (await admin('sendTeamLink', { id })).status === 200 && (await mailsBooked()) === b0 + 1);
    check('badges en plus : hors bornes refusé', (await admin('extraBadges', { id, n: 21 })).status === 400 && (await admin('extraBadges', { id, n: -1 })).status === 400);
    check('badges en plus : quota relevé', (await admin('extraBadges', { id, n: 2 })).status === 200 && (await s.admin.query('select team_quota($1) q', [id])).rows[0].q === quota + 2);
    const od = (await admin('data')).orders.find((o) => o.id === id);
    check('fiche de réservation : quota, membres, lien d’équipe', od.quota === quota + 2 && od.members === 0 && od.teamToken === ord.team_token && 'teamAt' in od && Array.isArray(od.team), JSON.stringify({ q: od.quota, m: od.members, t: od.teamToken }));
    await admin('extraBadges', { id, n: 0 });
  }
  // postes de contrôle, parcours (superadmin pour les postes)
  {
    cookie = gateCookie;
    const ctl = await admin('createUser', { id: 'paul.agent', name: 'Paul Agent', stands: [] });
    cookie = '';
    await admin('login', { id: 'paul.agent', password: ctl.password });
    await admin('password', { current: ctl.password, password: 'paul-secret-2027' });
    check('postes : réservé au superadmin', (await admin('saveCheckpoint', { name: 'Hall B', kind: 'space', active: true })).status === 403);
    check('parcours : ouvert aux commerciaux', Object.keys(await admin('journey', { q: v2o.code })).some((k) => /^\d+$/.test(k)));
    cookie = gateCookie;
    check('postes : l’entrée principale ne se désactive pas', (await admin('saveCheckpoint', { id: 'main', name: 'Entrée principale', kind: 'main', active: false })).status === 400);
    check('postes : l’entrée principale ne change pas de type', (await admin('saveCheckpoint', { id: 'main', name: 'Entrée principale', kind: 'space', active: true })).status === 400);
    const nw = await admin('saveCheckpoint', { name: 'Pavillon Élevage Nord', kind: 'space', active: true });
    check('postes : nouveau poste, identifiant tiré du nom', nw.status === 200 && nw.id === 'pavillon-elevage-nord' && rows(await admin('checkpoints')).some((c) => c.id === nw.id), JSON.stringify(nw));
    check('postes : renommage', (await admin('saveCheckpoint', { id: nw.id, name: 'Pavillon Nord', kind: 'space', active: true })).status === 200 && rows(await admin('checkpoints')).some((c) => c.id === nw.id && c.name === 'Pavillon Nord'));
    await admin('saveCheckpoint', { id: nw.id, name: 'Pavillon Nord', kind: 'space', active: false });
    check('postes : désactivé → absent des applis', !rows(await admin('checkpoints')).some((c) => c.id === nw.id));
    check('postes : liste complète pour l’admin, inactifs compris', rows(await admin('allCheckpoints')).some((c) => c.id === nw.id && c.active === false));
    check('postes : nom vide refusé', (await admin('saveCheckpoint', { name: '  ', kind: 'space', active: true })).status === 400);
    const jr = rows(await admin('journey', { q: vt[0].code }));
    check('parcours : un billet et ses passages', jr.length === 1 && jr[0].passages.length >= 2, JSON.stringify(jr).slice(0, 300));
    check('parcours : recherche trop courte refusée', (await admin('journey', { q: 'a' })).status === 400);
    await s.admin.query('delete from checkpoints where id = $1', [nw.id]);
  }

  // un visiteur ne lit ni n'écrit aucune table, et n'appelle pas les fonctions internes
  const tables = (await s.admin.query(`select tablename t from pg_tables where schemaname = 'public'`)).rows;
  // cas réel Supabase : des droits peuvent être donnés par défaut, la sécurité par ligne doit suffire
  await s.admin.query('grant select, insert, update, delete on all tables in schema public to anon');
  let leaks = 0;
  for (const { t } of tables) leaks += (await s.anon.query(`select 1 from public.${t}`)).rowCount + (await s.anon.query(`delete from public.${t}`)).rowCount;
  check(`aucune des ${tables.length} tables n’est lisible ou modifiable`, leaks === 0);
  for (const tb of ['scans', 'team_members', 'checkpoints']) check(`table fermée au site : ${tb}`, (await s.anon.query(`select 1 from public.${tb}`)).rowCount === 0 && (await s.anon.query(`delete from public.${tb}`)).rowCount === 0);
  for (const f of ['set_order_status', 'direct_sale', 'block_stand', 'set_catalog', 'hold_json', 'add_payment', 'set_refund', 'release_expired', 'queue_mails', 'notify', 'cinet_open', 'cinet_settle', 'cinet_state', 'cinet_attach', 'issue_tickets', 'scan', 'scan_cancel', 'scan_stats', 'journey', 'team_save', 'team_info']) check(`fonction interne refusée : ${f}`, /permission denied/.test(await err(s.rpc(f, { p_order: id, p_session: b }))));
} catch (e) {
  console.error(e);
  failures++;
} finally {
  sink.stop();
  await fake.close();
  space.closeAllConnections();
  space.close();
  await s.stop();
}
console.log(failures ? `\n${failures} vérification(s) en échec` : '\nTout est bon');
process.exit(failures ? 1 : 0);
