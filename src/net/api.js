// Lien avec le serveur de réservation. Sans adresse configurée (fichier hors ligne), ONLINE est faux
// et le site garde sa simulation locale. Configuré mais injoignable, il refuse les réservations :
// il ne doit jamais faire croire à une vente.
const URL_ = import.meta.env.VITE_SUPABASE_URL;
const KEY = import.meta.env.VITE_SUPABASE_KEY;
export const ONLINE = Boolean(URL_ && KEY);

/** Appelle une fonction du serveur. L'erreur porte le code du serveur, ou 'network'. */
async function rpc(name, params = {}) {
  let res;
  let body;
  try {
    res = await fetch(`${URL_}/rest/v1/rpc/${name}`, {
      method: 'POST',
      headers: { apikey: KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(10000),
    });
    body = await res.json();
  } catch {
    throw new Error('network');
  }
  if (!res.ok) throw new Error(body.message ?? 'network');
  return body;
}

/** Identifiant anonyme de l'acheteur, gardé si la page est rechargée. */
let session;
function buyerSession() {
  if (session) return session;
  session = crypto.randomUUID();
  try {
    session = sessionStorage.getItem('sara-session') ?? session;
    sessionStorage.setItem('sara-session', session);
  } catch {
    // stockage refusé par le navigateur : l'identifiant vaut pour cette page
  }
  return session;
}

export const catalog = () => rpc('catalog');
export const availability = () => rpc('availability', { p_session: buyerSession() });
export const myHold = () => rpc('my_hold', { p_session: buyerSession() });
export const hold = (ids) => rpc('hold_stands', { p_session: buyerSession(), p_ids: ids });
export const release = (ids) => rpc('release_stands', { p_session: buyerSession(), p_ids: ids });
export const extend = () => rpc('extend_hold', { p_session: buyerSession() });

/** Transmet la réservation. Renvoie { code, mail } ; mail : une confirmation part au client. `id` identique = même réservation. */
export const order = (id, buyer, cart) =>
  rpc('create_order', {
    p_session: buyerSession(),
    p_order: id,
    p_buyer: buyer,
    p_stands: cart.standList.map((s) => s.id),
    p_entries: cart.entryList.map((e) => ({ day: e.day, type: e.type.id, qty: e.qty })),
    p_total: cart.total,
  });

/** Paiement des entrées d'une commande. En attendant le prestataire de paiement, le serveur l'enregistre directement (mode test). */
export const payEntries = (id, method) => rpc('pay_entries', { p_session: buyerSession(), p_order: id, p_method: method });

export const sessionId = () => buyerSession();

/** Paiement en ligne CinetPay (fonction Supabase « cinetpay », ou le serveur de cet ordinateur). */
async function pay(action, params = {}) {
  let res;
  let body;
  try {
    res = await fetch(`${URL_}/functions/v1/cinetpay/${action}`, {
      method: 'POST',
      headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(params),
      signal: AbortSignal.timeout(40000),
    });
    body = await res.json();
  } catch {
    throw new Error('network');
  }
  if (!res.ok) throw new Error(body.message ?? 'network');
  return body;
}
/** { enabled, sandbox } : paiement en ligne possible ? */
export const payConfig = () => pay('config');
/** Entrées visiteurs : { session, order, method }. Renvoie { id, url } (page CinetPay) ou { done, code } (mode test). */
export const payStart = (params) => pay('start', params);
/** État vérifié d'un paiement : { status: pending | paid | failed | orphan, code, amount, kind }. */
export const payCheck = (id) => pay('check', { id });

/** Lien de paiement d'un exposant confirmé. */
export const paymentInfo = (token) => rpc('payment_info', { p_token: token });
export const declarePayment = (token, method) => rpc('declare_payment', { p_token: token, p_method: method });
