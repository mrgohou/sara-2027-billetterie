// Formulaire d'équipe exposant (page /exposants/equipe) : sans connexion, par le jeton secret du mail
// ou par n° de réservation et e-mail / téléphone de l'auteur de la réservation.
// POST /equipe/api/<action>, en JSON : open, find, save.

const PHOTO = /^data:image\/jpeg;base64,([A-Za-z0-9+/]+={0,2})$/;
const MAX_PHOTO = 60000;
const TRIES = 5;
const PAUSE_MS = 15 * 60 * 1000;

class Refus extends Error {
  constructor(message, status = 400) {
    super(message);
    this.status = status;
  }
}

const ERRORS = {
  team_not_found: ['Lien introuvable. Utilisez le lien de votre mail de réservation.', 404],
  team_closed: ['Ce formulaire est fermé : réservation retirée, expirée ou annulée.', 400],
  empty_team: ['Ajoutez au moins un membre.', 400],
  bad_member: ['Nom, prénoms, téléphone (+225…) et fonction sont demandés pour chaque membre.', 400],
};

/** Photo d'identité : un JPEG réduit par le navigateur (60 000 octets au plus). Rend le base64 seul. */
function photo(value) {
  const m = typeof value === 'string' && value.match(PHOTO);
  const bytes = m && Buffer.from(m[1], 'base64');
  if (!bytes || bytes.length > MAX_PHOTO || bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new Refus('Photo illisible : reprenez-la avec le bouton Photo.');
  return m[1];
}

/** Équipe vue par l'exposant : les photos redeviennent des images affichables. */
const view = (info) => info && { ...info, members: info.members.map((m) => ({ ...m, photo: `data:image/jpeg;base64,${m.photo}` })) };

export function equipeApi(db, mailer) {
  const failures = new Map(); // adresse IP → { n, until }

  const info = async (token) => {
    const out = typeof token === 'string' && token.length <= 100 ? (await db.query('select team_info($1) i', [token])).rows[0].i : null;
    if (!out) throw new Refus(ERRORS.team_not_found[0], 404);
    return view(out);
  };

  const actions = {
    open: ({ token }) => info(token),

    async find({ order, contact }, { ip }) {
      const f = failures.get(ip);
      if (f && f.n >= TRIES && f.until > Date.now()) throw new Refus('Trop d’essais. Réessayez dans 15 minutes.', 429);
      const code = String(order ?? '').trim().toUpperCase().slice(0, 30);
      const raw = String(contact ?? '').replace(/\s/g, '').toLowerCase().slice(0, 120);
      // téléphone tapé à l'ivoirienne (07 07 00 00 01) : comparé au numéro enregistré (+2250707000001)
      const digits = raw.replace(/[.-]/g, '');
      const who = /^0\d{9}$/.test(digits) ? `+225${digits}` : raw;
      const { rows } = who
        ? await db.query(`select team_token from orders where upper(code) = $1 and team_token is not null
            and (lower(email) = $2 or regexp_replace(phone, '\\s', '', 'g') = $2)`, [code, who])
        : { rows: [] };
      if (!rows.length) {
        const n = f && f.until > Date.now() ? f.n + 1 : 1;
        failures.set(ip, { n, until: Date.now() + PAUSE_MS });
        throw new Refus('Réservation introuvable : vérifiez le n° et l’e-mail ou le téléphone donnés à la réservation.', 404);
      }
      failures.delete(ip);
      return { token: rows[0].team_token, info: await info(rows[0].team_token) };
    },

    async save({ token, members, validate }) {
      if (!Array.isArray(members) || members.length > 50) throw new Refus(ERRORS.bad_member[0]);
      const list = members.map((m) => ({
        id: typeof m?.id === 'string' ? m.id : undefined,
        last: String(m?.last ?? ''),
        first: String(m?.first ?? ''),
        phone: String(m?.phone ?? '').replace(/\s/g, ''),
        role: String(m?.role ?? ''),
        photo: photo(m?.photo),
      }));
      try {
        const out = (await db.query('select team_save($1, $2, $3) i', [String(token ?? ''), JSON.stringify(list), validate === true])).rows[0].i;
        mailer.flush();
        return view(out);
      } catch (e) {
        if (e.message === 'too_many_members') {
          const q = (await db.query('select team_quota(id) q from orders where team_token = $1', [token])).rows[0]?.q ?? 0;
          throw new Refus(`Vous avez droit à ${q} badges.`);
        }
        throw e;
      }
    },
  };

  const headers = { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*', 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
  return async function handle(req, res, name) {
    if (req.method === 'OPTIONS') return res.writeHead(204, headers).end();
    const reply = (status, body) => res.writeHead(status, headers).end(JSON.stringify(body));
    try {
      if (req.method !== 'POST' || !Object.hasOwn(actions, name)) throw new Refus('Action inconnue.', 404);
      let body = '';
      for await (const chunk of req) {
        body += chunk;
        if (body.length > 1500000) throw new Refus('Demande trop longue : réduisez le nombre de photos.');
      }
      // en ligne, l'hébergeur ajoute l'adresse réelle en dernier : les précédentes peuvent venir du navigateur
      const ip = String(req.headers['x-forwarded-for'] ?? '').split(',').at(-1).trim() || req.socket.remoteAddress;
      reply(200, await actions[name](JSON.parse(body || '{}'), { ip }));
    } catch (e) {
      const known = ERRORS[e.message];
      if (!(e instanceof Refus) && !known) console.error(`Équipe ${name} :`, e.message);
      reply(e.status ?? known?.[1] ?? 400, { message: e instanceof Refus ? e.message : (known?.[0] ?? 'Action impossible. Réessayez.') });
    }
  };
}
