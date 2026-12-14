// Mails de la billetterie. À chaque étape d'une réservation d'emplacements (réservation, acompte, solde, désistement),
// un mail part au client, un à chaque commercial en charge et un au superadmin. Ils attendent dans la table `mails`
// et partent dès que la messagerie est réglée dans l'espace admin.
import nodemailer from 'nodemailer';
import { badgesPdf } from './badges.mjs';
import { ticketsPdf } from './billets.mjs';
import { CATEGORIES, EVENT, TICKETS, applyCatalog, dayLabel, formatArea, formatPrice } from '../src/config.js';
import { SECTORS } from '../src/venue/site.js';

const RETRY_MS = 60 * 1000;
const MAX_ATTEMPTS = 10;
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** Réservations complètes : emplacements, entrées, paiements, commerciaux en charge, historique et mails. */
export const ORDERS_SQL = `
  select o.id, o.code, o.first_name "first", o.last_name "last", o.company, o.species, o.email, o.phone, o.amount, o.status, o.note, o.created_at "createdAt",
    o.channel, o.paid_at "paidAt", o.pay_method "payMethod", o.pay_declared_at "payDeclaredAt", o.pay_token "payToken", o.created_by "createdBy",
    o.release_at "releaseAt", o.refund, o.refund_at "refundAt", o.team_token "teamToken", o.team_at "teamAt",
    case when exists (select 1 from order_stands os where os.order_id = o.id) then team_quota(o.id) end quota,
    o.extra_badges extra,
    (select count(*) from team_members m where m.order_id = o.id and m.replaced_at is null)::int members,
    coalesce((select json_agg(json_build_object('first', m.first_name, 'last', m.last_name, 'role', m.role, 'phone', m.phone) order by m.last_name, m.first_name)
      from team_members m where m.order_id = o.id and m.replaced_at is null), '[]') team,
    coalesce((select sum(p.amount) from payments p where p.order_id = o.id), 0)::int "paidSum",
    coalesce((select array_agg(x) from order_sellers(o.id) x), '{}') owners,
    coalesce((select json_agg(json_build_object('id', a.id, 'name', a.name, 'email', a.email, 'phone', a.phone) order by a.name)
      from accounts a where a.id in (select order_sellers(o.id))), '[]') sellers,
    coalesce((select json_agg(json_build_object('id', p.id, 'amount', p.amount, 'method', p.method, 'at', p.paid_at, 'account', p.account) order by p.paid_at, p.id)
      from payments p where p.order_id = o.id), '[]') payments,
    coalesce((select json_agg(json_build_object('account', ev.account, 'action', ev.action, 'at', ev.at) order by ev.id) from order_events ev where ev.order_id = o.id), '[]') events,
    coalesce((select json_agg(json_build_object('id', s.id, 'cat', s.cat, 'area', s.area, 'sector', s.sector, 'price', os.price) order by s.id)
      from order_stands os join stands s on s.id = os.stand_id where os.order_id = o.id), '[]') stands,
    coalesce((select json_agg(json_build_object('day', e.day, 'type', e.type, 'qty', e.qty, 'price', e.price) order by e.day, e.type)
      from order_entries e where e.order_id = o.id), '[]') entries,
    coalesce((select json_agg(json_build_object('kind', m.kind, 'to', m.recipient, 'account', m.account, 'sent', m.sent_at, 'attempts', m.attempts, 'error', m.error) order by m.id)
      from mails m where m.order_id = o.id), '[]') mails
  from orders o`;

export const PAY_LABELS = { orange: 'Orange Money', wave: 'Wave', mtn: 'MTN MoMo', moov: 'Moov Money', card: 'Carte bancaire', cinetpay: 'CinetPay (en ligne)', pispi: 'Mobile Money PI-SPI', virement: 'Virement bancaire', cheque: 'Chèque', especes: 'Espèces', autre: 'Autre moyen' };
/** Date et heure d'Abidjan, en toutes lettres. */
export const longDate = (d) => new Date(d).toLocaleString('fr-FR', { timeZone: 'Africa/Abidjan', day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' }).replace(':', ' h ');

/**
 * Contenu d'un mail. Les données du client sont échappées.
 * `mail` : { kind, to, account, paymentId, tickets, members } ; kind : booked, payment, paid, deposit, balance, withdrawn, badges ;
 * to : client, seller, admin.
 */
export function compose(o, mail, { adminUrl = '', siteUrl = '', adminEmail = '' } = {}) {
  const { kind, to } = mail;
  const name = `${o.first} ${o.last}`.trim();
  const who = o.company || name;
  const pay = o.payments.find((p) => p.id === mail.paymentId) ?? o.payments.at(-1);
  const rest = o.amount - o.paidSum;
  const spaces = [...new Set(o.stands.map((s) => SECTORS[s.sector]?.short).filter(Boolean))].join(', ');
  const link = `${siteUrl}/paiement.html?t=${o.payToken}`;
  const adminLink = `${adminUrl}/admin/#${o.code}`;
  // formulaire d'équipe : un lien secret par réservation d'emplacements
  const teamLink = o.teamToken && `${siteUrl}/exposants/equipe?t=${o.teamToken}`;
  const teamButton = teamLink && ['Inscrire mon équipe', teamLink];
  const teamReminder = teamLink && !o.teamAt ? `Pensez à inscrire votre équipe pour recevoir vos badges : ${teamLink}` : '';

  // ---------- blocs ----------
  const items = [
    ...o.stands.map((s) => [`${CATEGORIES[s.cat].label} ${s.id}`, `${SECTORS[s.sector]?.short ?? ''} · ${formatArea(Number(s.area))}`, s.price]),
    ...o.entries.map((e) => [`Entrée ${TICKETS.find((t) => t.id === e.type).label.toLowerCase()} × ${e.qty}`, dayLabel(e.day, true), e.price * e.qty]),
  ];
  const booking = {
    title: 'Votre réservation',
    rows: [['N° de réservation', o.code], ...(spaces ? [['Espace', spaces]] : []), ['Réservée le', longDate(o.createdAt)]],
    items,
    totals: [
      ['Montant total', formatPrice(o.amount)],
      ...(o.paidSum && o.paidSum < o.amount ? [['Déjà payé', formatPrice(o.paidSum)], ['Reste à solder', formatPrice(rest)]] : []),
    ],
  };
  const client = { title: 'Client', rows: [['Entreprise', o.company || '—'], ['Contact', name], ['Téléphone', o.phone], ['E-mail', o.email], ...(o.species ? [['Animaux présentés', o.species]] : [])] };
  const sellers = o.sellers.length
    ? o.sellers.map((s) => ({ title: o.sellers.length > 1 ? `Commercial : ${s.name}` : 'Votre commercial dédié', rows: [['Nom et prénoms', s.name], ['Téléphone', s.phone || '—'], ['E-mail', s.email || '—']] }))
    : [{ title: 'Votre contact', rows: [['Équipe', `${EVENT.name}`], ['E-mail', adminEmail || '—']] }];
  const sellersFor = (title) => (o.sellers.length ? o.sellers.map((s) => ({ title, rows: [['Nom et prénoms', s.name], ['Téléphone', s.phone || '—'], ['E-mail', s.email || '—']] })) : [{ title, rows: [['Commercial', 'Aucun : emplacements non attribués']] }]);
  const payment = pay && { title: 'Paiement reçu', rows: [['Montant', formatPrice(pay.amount)], ['Canal de paiement', PAY_LABELS[pay.method] ?? pay.method], ['Date et heure', longDate(pay.at)]] };
  const deadline = o.releaseAt && { title: 'Délai de déblocage', rows: [['Échéance', longDate(o.releaseAt)], ['Sans acompte ni solde à cette date', 'les emplacements sont remis en vente']] };

  const badges = mail.members
    ? `Les badges de votre équipe (${mail.members}) sont en pièce jointe, valables tous les jours du salon. Chaque badge porte la photo et le nom d’une personne : remettez-le-lui. Présentez-le à chaque contrôle, imprimé ou sur téléphone.`
    : mail.tickets
      ? `Vos ${mail.tickets} badges exposant sont en pièce jointe, valables tous les jours du salon. Remettez-en un à chaque personne de votre équipe : chaque badge ne sert qu’à une personne.`
      : '';

  // ---------- textes ----------
  const staff = to !== 'client';
  const lead = to === 'admin' ? 'Pour information. ' : '';
  const T = {
    booked: {
      client: {
        subject: `${EVENT.name} : réservation ${o.code} enregistrée`,
        title: 'Votre réservation est enregistrée',
        paragraphs: [
          `Bonjour ${o.first},`,
          `Nous avons bien reçu votre réservation pour le ${EVENT.name}. Elle porte le numéro ${o.code}.`,
          o.releaseAt
            ? `Vos emplacements vous sont gardés jusqu’au ${longDate(o.releaseAt)}. Pour les garder, versez au moins un acompte avant cette date : sinon, ils seront remis en vente.`
            : 'Votre commercial vous contacte pour finaliser votre réservation.',
          'Votre commercial dédié est à votre disposition pour toute question.',
          teamLink ? 'Inscrivez dès maintenant les membres de votre équipe présents sur le stand, avec leur photo : chacun recevra son badge nominatif dès le solde de votre réservation.' : '',
        ],
        blocks: [booking, ...sellers],
        button: teamButton,
      },
      seller: {
        subject: `Nouvelle réservation ${o.code} : ${who}`,
        title: 'Nouvelle réservation à traiter',
        paragraphs: [`${who} vient de réserver dans votre espace. Contactez le client pour la finaliser.`, o.releaseAt ? `Délai de déblocage : ${longDate(o.releaseAt)}. Sans acompte ni solde à cette date, les emplacements sont remis en vente.` : ''],
        blocks: [client, booking],
      },
      admin: {
        subject: `Réservation ${o.code} : ${who}`,
        title: 'Nouvelle réservation',
        paragraphs: [`${who} vient de réserver.`],
        blocks: [client, ...sellersFor('Commercial en charge'), booking, ...(deadline ? [deadline] : [])],
      },
    },
    deposit: {
      client: {
        subject: `${EVENT.name} : acompte reçu pour la réservation ${o.code}`,
        title: 'Nous avons reçu votre acompte',
        paragraphs: [`Bonjour ${o.first},`, `Nous accusons réception de votre acompte de ${formatPrice(pay?.amount ?? 0)} pour la réservation ${o.code}. Vos emplacements vous sont gardés.`, `Reste à solder : ${formatPrice(rest)}.`, teamReminder],
        blocks: [payment, booking, ...sellers],
        button: o.payToken && ['Régler le solde', link],
      },
      seller: {
        subject: `Acompte reçu ${o.code} : ${who}`,
        title: 'Acompte versé',
        paragraphs: [`${who} a versé un acompte. Le délai de déblocage est arrêté. Reste à solder : ${formatPrice(rest)}.`],
        blocks: [payment, client, booking],
      },
      admin: {
        subject: `Acompte ${o.code} : ${who}`,
        title: 'Acompte versé',
        paragraphs: [`${lead}${who} a versé un acompte. Reste à solder : ${formatPrice(rest)}.`],
        blocks: [payment, client, ...sellersFor('Commercial en charge'), booking],
      },
    },
    balance: {
      client: {
        subject: `${EVENT.name} : réservation ${o.code} soldée`,
        title: 'Votre réservation est soldée',
        paragraphs: [
          `Bonjour ${o.first},`,
          `Nous accusons réception de votre paiement de ${formatPrice(pay?.amount ?? 0)}. Votre réservation ${o.code} est entièrement réglée. À bientôt au ${EVENT.place}.`,
          badges,
          teamReminder,
        ],
        blocks: [payment, booking, ...sellers],
        button: !o.teamAt && teamButton,
      },
      seller: {
        subject: `Réservation soldée ${o.code} : ${who}`,
        title: 'Réservation soldée',
        paragraphs: [`${who} a soldé sa réservation.`],
        blocks: [payment, client, booking],
      },
      admin: {
        subject: `Soldé ${o.code} : ${who}`,
        title: 'Réservation soldée',
        paragraphs: [`${lead}${who} a soldé sa réservation.`],
        blocks: [payment, client, ...sellersFor('Commercial en charge'), booking],
      },
    },
    withdrawn: {
      client: {
        subject: `${EVENT.name} : annulation de la réservation ${o.code}`,
        title: 'Votre réservation est annulée',
        paragraphs: [
          `Bonjour ${o.first},`,
          `Nous prenons note de votre désistement : la réservation ${o.code} est annulée et ses emplacements sont remis en vente.`,
          o.paidSum ? `Vous avez déjà versé ${formatPrice(o.paidSum)}. Votre commercial vous contacte pour le remboursement.` : 'Si vous changez d’avis, contactez votre commercial.',
        ],
        blocks: [booking, ...sellers],
      },
      seller: {
        subject: `Désistement ${o.code} : ${who}`,
        title: 'Le client s’est désisté',
        paragraphs: [`${who} a annulé sa réservation. Les emplacements sont remis en vente.`, o.paidSum ? `Déjà payé : ${formatPrice(o.paidSum)}. La réservation passe en procédure de remboursement.` : ''],
        blocks: [client, booking],
      },
      admin: {
        subject: `Désistement ${o.code} : ${who}`,
        title: 'Désistement',
        paragraphs: [`${lead}${who} a annulé sa réservation.`, o.paidSum ? `Déjà payé : ${formatPrice(o.paidSum)}. Remboursement à suivre.` : ''],
        blocks: [client, ...sellersFor('Commercial en charge'), booking],
      },
    },
    badges: {
      client: {
        subject: `Vos badges exposant — ${EVENT.name}`,
        title: 'Les badges de votre équipe',
        paragraphs: [
          `Bonjour ${o.first},`,
          badges,
          (mail.names ?? []).length ? `Membres : ${mail.names.join(', ')}.` : '',
          `Pour modifier votre équipe, revenez sur votre lien : les badges des personnes modifiées ou retirées ne seront plus valables, et vous recevrez les nouveaux.`,
        ],
        blocks: [booking],
        button: teamButton,
      },
    },
    payment: {
      client: {
        subject: `${EVENT.name} : réglez votre réservation ${o.code}`,
        title: 'Votre réservation est confirmée',
        paragraphs: [`Bonjour ${o.first || name},`, `Merci d’avoir confirmé votre réservation ${o.code} avec notre équipe.`, 'Pour la régler, ouvrez votre lien de paiement personnel. Vous y choisirez Mobile Money PI-SPI, virement bancaire ou chèque.', ...(o.releaseAt ? [`À régler, au moins en partie, avant le ${longDate(o.releaseAt)}.`] : [])],
        blocks: [booking, ...sellers],
        button: ['Régler ma réservation', link],
        end: `Ce lien vous est réservé : ne le transférez pas. Lien direct : ${link}`,
      },
    },
    paid: {
      client: {
        subject: `${EVENT.name} : vos entrées ${o.code}`,
        title: 'Paiement reçu, voici vos entrées',
        paragraphs: [
          `Bonjour ${o.first},`,
          `Merci pour votre achat${o.payMethod ? ` par ${PAY_LABELS[o.payMethod] ?? o.payMethod}` : ''}.`,
          mail.tickets
            ? `Vos ${mail.tickets > 1 ? `${mail.tickets} billets sont` : 'billet est'} en pièce jointe : un billet par personne, avec son propre QR code. À l’entrée du ${EVENT.place}, chaque personne présente le sien, imprimé ou sur téléphone. Chaque billet n’est valable que pour un passage : ne les partagez pas.`
            : `Présentez la référence ${o.code} à l’entrée du ${EVENT.place}.`,
        ],
        blocks: [{ ...booking, title: 'Vos entrées', totals: [['Montant payé', formatPrice(o.amount)]] }],
      },
    },
  }[kind][to];
  const end = T.end ?? (staff ? `Espace admin : ${adminLink}` : `Pour toute question, répondez à ce message ou contactez votre commercial. ${EVENT.place}.`);
  const paragraphs = T.paragraphs.filter(Boolean);
  const blocks = T.blocks.filter(Boolean);

  const text = [
    ...paragraphs,
    ...blocks.flatMap((b) => ['', b.title.toUpperCase(), ...b.rows.map(([k, v]) => `${k} : ${v}`), ...(b.items ?? []).map(([a, c, p]) => `- ${a}, ${c} : ${formatPrice(p)}`), ...(b.totals ?? []).map(([k, v]) => `${k} : ${v}`)]),
    '',
    ...(T.button ? [`${T.button[0]} : ${T.button[1]}`, ''] : []),
    end,
  ].join('\n');

  const line = 'padding:8px 0;border-top:1px solid #e3e8de';
  const block = (b) => `<h2 style="margin:22px 0 6px;font-size:15px;letter-spacing:.04em;text-transform:uppercase;color:#1d6b3a">${esc(b.title)}</h2>
<table role="presentation" width="100%" style="border-collapse:collapse">
${b.rows.map(([k, v]) => `<tr><td style="${line};color:#55624f">${esc(k)}</td><td align="right" style="${line};font-weight:bold">${esc(v)}</td></tr>`).join('')}
${(b.items ?? []).map(([a, c, p]) => `<tr><td style="${line}"><b>${esc(a)}</b><br><span style="color:#55624f">${esc(c)}</span></td><td align="right" style="${line};white-space:nowrap">${formatPrice(p)}</td></tr>`).join('')}
${(b.totals ?? []).map(([k, v], i) => `<tr><td style="padding:10px 0;border-top:${i ? '1px solid #e3e8de' : '2px solid #1f2b1b'}"><b>${esc(k)}</b></td><td align="right" style="padding:10px 0;border-top:${i ? '1px solid #e3e8de' : '2px solid #1f2b1b'};white-space:nowrap"><b>${esc(v)}</b></td></tr>`).join('')}
</table>`;
  const button = T.button ? `<p style="margin:22px 0"><a href="${esc(T.button[1])}" style="display:inline-block;padding:14px 22px;background:#cf3800;color:#fff;font-weight:bold;text-decoration:none;border-radius:0 12px 0 12px">${esc(T.button[0])}</a></p>` : '';
  const html = `<!doctype html><html lang="fr"><body style="margin:0;padding:24px 12px;background:#f1f5ec;font:16px/1.5 Arial,sans-serif;color:#1f2b1b">
<table role="presentation" width="100%" style="max-width:580px;margin:0 auto;background:#fff;border-radius:0 20px 0 20px" cellpadding="0" cellspacing="0"><tr><td style="padding:28px">
<p style="margin:0 0 16px;font-weight:bold;color:#1d6b3a">${esc(EVENT.name)}</p>
<h1 style="margin:0 0 16px;font-size:24px;line-height:1.25">${esc(T.title)}</h1>
${paragraphs.map((p) => `<p style="margin:0 0 10px">${esc(p)}</p>`).join('\n')}
${blocks.map(block).join('\n')}
${button}
<p style="margin:22px 0 0;color:#55624f">${esc(end)}</p>
</td></tr></table></body></html>`;
  return { subject: T.subject, text, html };
}

export function transport({ host, port, user, pass }) {
  const local = host === 'localhost'; // messagerie d'essai, sans chiffrement
  return nodemailer.createTransport({ host, port, secure: port === 465, requireTLS: port !== 465 && !local, ignoreTLS: local, auth: user ? { user, pass } : undefined, connectionTimeout: 15000, greetingTimeout: 15000, socketTimeout: 20000 });
}

/** Raison d'un échec, en clair. */
export function mailError(e) {
  if (e.code === 'NOADMIN') return 'Indiquez l’adresse du superadmin qui reçoit les réservations, dans les réglages.';
  if (e.code === 'NOSELLER') return `${e.message} n’a pas d’adresse e-mail. Ajoutez-la dans Équipe.`;
  if (e.code === 'EAUTH' && /application-specific|InvalidSecondFactor|534/i.test(`${e.responseCode} ${e.response}`))
    return 'Gmail demande un mot de passe d’application, pas le mot de passe du compte. Activez la validation en deux étapes, puis créez-le sur myaccount.google.com/apppasswords.';
  if (e.code === 'EAUTH') return 'La messagerie refuse l’adresse ou le mot de passe. Avec Gmail : l’adresse doit être celle du compte qui a créé le mot de passe d’application, et le code de 16 lettres doit être collé en entier.';
  if (['EDNS', 'ENOTFOUND', 'ECONNECTION', 'ETIMEDOUT', 'ESOCKET', 'ECONNREFUSED'].includes(e.code)) return 'La messagerie est injoignable. Vérifiez le serveur, le port et la connexion internet.';
  if (e.code === 'EENVELOPE') return 'L’adresse du destinataire ou de l’expéditeur est refusée.';
  return `Envoi refusé : ${String(e.message).slice(0, 200)}`;
}

/** Mails du client qui portent ses billets : entrées payées, réservation d'emplacements soldée. */
const TICKET_MAILS = new Set(['paid', 'balance']);

/** Envoie les mails en attente, un passage à la fois. */
export function startMailer(db, adminUrl, siteUrl) {
  let running = null;
  let again = false;
  async function pass() {
    const [cfg] = (await db.query('select email, smtp from admin_settings where smtp is not null')).rows;
    if (!cfg) return;
    const { rows } = await db.query('select id, order_id, kind, recipient, account, payment_id from mails where sent_at is null and attempts < $1 order by id', [MAX_ATTEMPTS]);
    if (!rows.length) return;
    applyCatalog((await db.query('select catalog() c')).rows[0].c);
    const smtp = transport(cfg.smtp);
    for (const m of rows) {
      const [o] = (await db.query(`${ORDERS_SQL} where o.id = $1`, [m.order_id])).rows;
      try {
        let address = o.email;
        if (m.recipient === 'admin') address = cfg.email;
        if (m.recipient === 'seller') address = (await db.query('select name, email from accounts where id = $1', [m.account])).rows[0];
        if (m.recipient === 'admin' && !address) throw Object.assign(new Error(), { code: 'NOADMIN' });
        if (m.recipient === 'seller') {
          if (!address?.email) throw Object.assign(new Error(address?.name ?? 'Le commercial'), { code: 'NOSELLER' });
          address = address.email;
        }
        const seller = o.sellers.find((s) => s.email);
        const replyTo = m.recipient === 'client' ? seller?.email || cfg.email || undefined : o.email;
        const mail = { kind: m.kind, to: m.recipient, account: m.account, paymentId: m.payment_id && Number(m.payment_id) };
        // commande soldée : billets du client en pièce jointe (créés une fois, mêmes codes si le mail repart)
        const attachments = [];
        // équipe inscrite et réservation soldée : badges nominatifs de toute l'équipe active
        if (m.recipient === 'client' && (m.kind === 'badges' || TICKET_MAILS.has(m.kind)) && o.teamAt && o.status === 'paid') {
          const members = (await db.query('select first_name "first", last_name "last", role, photo, badge_code from team_members where order_id = $1 and replaced_at is null order by created_at, last_name', [o.id])).rows;
          if (members.length) {
            mail.members = members.length;
            mail.names = members.map((x) => `${x.first} ${x.last}`);
            attachments.push({ filename: `${EVENT.name.replace(/\s+/g, '_')}_badges_${o.code}.pdf`, content: await badgesPdf(o, members), contentType: 'application/pdf' });
          }
        }
        if (m.recipient === 'client' && TICKET_MAILS.has(m.kind)) {
          const tickets = (await db.query('select * from issue_tickets($1)', [o.id])).rows;
          if (tickets.length) {
            mail.tickets = tickets.length;
            attachments.push({ filename: `${EVENT.name.replace(/\s+/g, '_')}_billets_${o.code}.pdf`, content: await ticketsPdf(o, tickets), contentType: 'application/pdf' });
          }
        }
        await smtp.sendMail({ from: { name: EVENT.name, address: cfg.smtp.from }, to: address, replyTo, attachments, ...compose(o, mail, { adminUrl, siteUrl, adminEmail: cfg.email }) });
        await db.query(`update mails set sent_at = now(), error = '' where id = $1`, [m.id]);
      } catch (e) {
        await db.query('update mails set attempts = attempts + 1, error = $2 where id = $1', [m.id, mailError(e)]);
      }
    }
  }
  /** Passe en revue la file. Une demande reçue pendant un envoi relance un passage. */
  async function flush() {
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      do {
        again = false;
        await pass().catch((e) => console.error('Envoi des mails :', e.message));
      } while (again);
    })();
    await running;
    running = null;
  }
  const timer = setInterval(flush, RETRY_MS);
  flush();
  return { flush, stop: () => (clearInterval(timer), running) };
}
