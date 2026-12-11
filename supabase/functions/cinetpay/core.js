// Paiement CinetPay (API v1) des entrées visiteurs, partagé par le serveur de cet ordinateur (Node) et la
// fonction Supabase (Deno). Les exposants, eux, paient par Mobile Money PI-SPI : pas de paiement en ligne pour eux.
// N'utilise que fetch. Les clés restent sur le serveur : le navigateur reçoit seulement l'adresse de paiement.
//
// Parcours : start → le client paie sur la page CinetPay → CinetPay prévient le serveur (notify) et renvoie le
// client sur le site (check). Dans les deux cas, l'état est redemandé à CinetPay avant d'être enregistré.

const SANDBOX = 'https://api.cinetpay.net';
const PRODUCTION = 'https://api.cinetpay.co';
const OPERATORS = { orange: 'OM', mtn: 'MTN', moov: 'MOOV' };
const FAILED = new Set(['FAILED', 'EXPIRED', 'INSUFFICIENT_BALANCE', 'TRANSACTION_EXIST', 'USER_NOT_FOUND', 'USER_IS_BLOCKED', 'NOT_ALLOWED']);

/** Client CinetPay. Sans clé ni mot de passe : null (entrées payées en mode test). */
export function createCinetPay({ apiKey, apiPassword, baseUrl, country = 'CI', channel = 'PUSH', fetch: http = globalThis.fetch } = {}) {
  if (!apiKey || !apiPassword) return null;
  const base = (baseUrl || (apiKey.startsWith('sk_live_') ? PRODUCTION : SANDBOX)).replace(/\/+$/, '');
  let token = null;
  let tokenUntil = 0;

  async function request(method, path, body, auth = true, retried = false) {
    const headers = { Accept: 'application/json', 'Content-Type': 'application/json' };
    if (auth) headers.Authorization = `Bearer ${await login()}`;
    let res;
    let data;
    try {
      res = await http(base + path, { method, headers, body: body && JSON.stringify(body), signal: AbortSignal.timeout(30000) });
      data = await res.json();
    } catch {
      throw new Error('payment_network');
    }
    if (data?.data && typeof data.data === 'object') data = { ...data, ...data.data };
    if (auth && (Number(data?.code) === 1003 || data?.status === 'EXPIRED_TOKEN' || data?.status === 'INVALID_TOKEN')) {
      token = null; // jeton périmé : une nouvelle connexion, une seule fois
      if (!retried) return request(method, path, body, auth, true);
    }
    return { http: res.status, data: data ?? {} };
  }

  async function login() {
    if (token && Date.now() < tokenUntil) return token;
    const { data } = await request('POST', '/v1/oauth/login', { api_key: apiKey, api_password: apiPassword }, false);
    if (!data.access_token) throw new Error('payment_auth');
    token = data.access_token;
    tokenUntil = Date.now() + 23 * 3600 * 1000; // le jeton vaut 24 h
    return token;
  }

  return {
    sandbox: !apiKey.startsWith('sk_live_'),
    /** Crée le paiement. Renvoie { url, paymentToken, notifyToken }. */
    async init(p) {
      const body = {
        currency: 'XOF',
        merchant_transaction_id: p.id,
        amount: p.amount,
        lang: 'fr',
        designation: p.designation.slice(0, 255),
        client_email: p.email,
        client_first_name: p.first,
        client_last_name: p.last,
        success_url: p.returnUrl,
        failed_url: p.returnUrl,
        notify_url: p.notifyUrl,
        channel,
      };
      // moyen choisi sur le site ouvert directement ; Wave et la carte : page CinetPay avec tous les moyens
      // (CinetPay refuse Wave en présélection, et une référence refusée ne peut pas resservir)
      if (OPERATORS[p.method]) body.payment_method = `${OPERATORS[p.method]}_${country}`;
      const { data } = await request('POST', '/v1/payment', body);
      if (!data.payment_url) throw new Error('payment_refused');
      return { url: data.payment_url, paymentToken: data.payment_token ?? '', notifyToken: data.notify_token ?? '' };
    },
    /** État du paiement chez CinetPay : 'paid', 'failed' ou 'pending'. */
    async status(id) {
      const { http: code, data } = await request('GET', `/v1/payment/${encodeURIComponent(id)}`);
      const status = String(data.status ?? '').toUpperCase();
      if (code < 400 && (status === 'SUCCESS' || Number(data.code) === 100)) return 'paid';
      if (FAILED.has(status)) return 'failed';
      return 'pending';
    },
  };
}

/** Comparaison en temps constant : la durée ne trahit pas la partie juste du jeton. */
function sameToken(a, b) {
  a = String(a ?? '');
  b = String(b ?? '');
  if (!a || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const name = (s, fallback) => (String(s ?? '').trim().length >= 2 ? String(s).trim().slice(0, 255) : fallback);
const visible = ({ notify: _, ...state }) => state;

/**
 * Actions appelées par le site : config, start, check ; et par CinetPay : notify.
 * `rpc(nom, paramètres)` appelle la base avec la clé service. `onPaid` : après un paiement enregistré (mails).
 */
export function createPaymentHandler({ rpc, cinetpay, siteUrl, notifyUrl, onPaid = () => {} }) {
  async function verify(id) {
    let state = await rpc('cinet_state', { p_id: id });
    if (!state) throw new Error('order_not_found');
    if (state.status === 'pending' && cinetpay) {
      const status = await cinetpay.status(id);
      if (status !== 'pending') {
        state = await rpc('cinet_settle', { p_id: id, p_status: status });
        if (state.status === 'paid') await onPaid(state);
      }
    }
    return state;
  }

  return async function handle(action, body = {}) {
    if (action === 'config') return { enabled: Boolean(cinetpay), sandbox: cinetpay?.sandbox ?? false, exhibitors: false };

    if (action === 'start') {
      if (body.token !== undefined) throw new Error('payment_unavailable'); // exposants : PI-SPI
      const t = await rpc('cinet_open', { p_session: body.session, p_order: body.order, p_token: null, p_amount: null, p_method: body.method });
      if (!cinetpay) {
        // aucun compte CinetPay configuré : entrées payées en mode test, comme avant
        const state = await rpc('cinet_settle', { p_id: t.id, p_status: 'paid' });
        await onPaid(state);
        return { done: true, ...visible(state) };
      }
      const pay = await cinetpay.init({
        id: t.id,
        amount: t.amount,
        method: body.method,
        designation: `SARA 2027 · entrées · ${t.code}`,
        email: t.email,
        first: name(t.first, name(t.company, 'Client')),
        last: name(t.last, 'SARA'),
        returnUrl: `${siteUrl}/?cinetpay=${t.id}`,
        notifyUrl,
      });
      await rpc('cinet_attach', { p_id: t.id, p_payment_token: pay.paymentToken, p_notify_token: pay.notifyToken });
      return { id: t.id, url: pay.url };
    }

    if (action === 'check') {
      if (typeof body.id !== 'string' || !/^SARA[0-9A-F]{20}$/.test(body.id)) throw new Error('order_not_found');
      return visible(await verify(body.id));
    }

    if (action === 'notify') {
      const id = body.merchant_transaction_id;
      const state = typeof id === 'string' && (await rpc('cinet_state', { p_id: id }));
      if (!state || !sameToken(state.notify, body.notify_token)) throw new Error('forbidden');
      await verify(id);
      return { ok: true };
    }

    throw new Error('function_not_found');
  };
}
