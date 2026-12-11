// Faux CinetPay pour les tests : mêmes adresses que l'API v1 (connexion, création, état) et une page de paiement
// qui, comme la vraie, prévient le serveur (notify) puis renvoie le client sur le site.
//   /pay/<id>?r=ok   → payé      /pay/<id>?r=ko → refusé      /pay/<id>?r=wait → laissé en attente
import { randomBytes } from 'node:crypto';
import http from 'node:http';

export const FAKE_KEY = 'sk_test_essai_sara';
export const FAKE_PASSWORD = 'mot-de-passe-essai';

export async function startFakeCinetPay(port) {
  const fake = { result: 'ok', refuse: [] }; // issue de la page sans « ?r= » ; moyens refusés à la création
  const payments = new Map(); // merchant_transaction_id → { body, status, notifyToken }
  const notices = []; // notifications envoyées au serveur : { status, body }
  let logins = 0;
  const token = 'jeton-essai';
  const json = (res, code, body) => res.writeHead(code, { 'Content-Type': 'application/json' }).end(JSON.stringify(body));

  const server = http.createServer(async (req, res) => {
    let raw = '';
    for await (const c of req) raw += c;
    const url = new URL(req.url, `http://localhost:${port}`);
    const body = raw ? JSON.parse(raw) : {};
    if (req.method === 'POST' && url.pathname === '/v1/oauth/login') {
      logins++;
      if (body.api_key !== FAKE_KEY || body.api_password !== FAKE_PASSWORD) return json(res, 401, { code: 1005, status: 'INVALID_CREDENTIALS', description: 'Identifiants invalides' });
      return json(res, 200, { code: 200, status: 'OK', access_token: token });
    }
    if (url.pathname.startsWith('/v1/') && req.headers.authorization !== `Bearer ${token}`) return json(res, 401, { code: 1002, status: 'INVALID_TOKEN' });
    if (req.method === 'POST' && url.pathname === '/v1/payment') {
      const missing = ['currency', 'merchant_transaction_id', 'amount', 'designation', 'client_email', 'client_first_name', 'client_last_name', 'success_url', 'failed_url', 'notify_url', 'channel'].filter((k) => !body[k]);
      const long = ['success_url', 'failed_url', 'notify_url'].filter((k) => String(body[k]).length > 120);
      if (missing.length || long.length || body.amount < 100 || body.amount > 2500000) return json(res, 400, { code: 1004, status: 'INVALID_PARAMS', description: [...missing, ...long].join(',') });
      if (fake.refuse?.includes(body.payment_method)) return json(res, 500, { code: '-1', message: 'OPERATION_ERROR' });
      if (payments.has(body.merchant_transaction_id)) return json(res, 400, { code: 1200, status: 'TRANSACTION_EXIST', description: 'déjà créé' });
      const notifyToken = randomBytes(16).toString('hex');
      payments.set(body.merchant_transaction_id, { body, status: 'INITIATED', notifyToken });
      return json(res, 200, {
        code: 200,
        status: 'OK',
        payment_token: randomBytes(8).toString('hex'),
        notify_token: notifyToken,
        transaction_id: `CP${Date.now()}`,
        merchant_transaction_id: body.merchant_transaction_id,
        payment_url: `http://localhost:${port}/pay/${body.merchant_transaction_id}`,
      });
    }
    const st = url.pathname.match(/^\/v1\/payment\/(.+)$/);
    if (req.method === 'GET' && st) {
      const p = payments.get(decodeURIComponent(st[1]));
      if (!p) return json(res, 404, { code: 404, status: 'NOT_FOUND' });
      const code = { SUCCESS: 100, FAILED: 2010, INITIATED: 2001 }[p.status];
      return json(res, 200, { code, status: p.status, merchant_transaction_id: st[1], transaction_id: 'CP1', user: { name: 'Essai', email: p.body.client_email } });
    }
    const page = url.pathname.match(/^\/pay\/(.+)$/);
    if (page) {
      const id = decodeURIComponent(page[1]);
      const p = payments.get(id);
      if (!p) return res.writeHead(404).end('inconnu');
      const r = url.searchParams.get('r') ?? fake.result;
      if (r === 'ok') p.status = 'SUCCESS';
      if (r === 'ko') p.status = 'FAILED';
      if (r !== 'wait' && url.searchParams.get('notify') !== 'non') {
        const notice = await fetch(p.body.notify_url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ notify_token: p.notifyToken, merchant_transaction_id: id, transaction_id: 'CP1' }),
        }).then(async (x) => ({ status: x.status, body: await x.json() }), (e) => ({ status: 0, body: e.message }));
        notices.push(notice);
      }
      return res.writeHead(302, { Location: r === 'ko' ? p.body.failed_url : p.body.success_url }).end();
    }
    json(res, 404, { code: 404, status: 'NOT_FOUND' });
  });
  await new Promise((resolve) => server.listen(port, 'localhost', resolve));
  return Object.assign(fake, {
    url: `http://localhost:${port}`,
    payments,
    notices,
    logins: () => logins,
    /** Change l'état d'un paiement, comme si le client payait sans revenir sur le site. */
    set(id, status) {
      payments.get(id).status = status;
    },
    close: () => new Promise((resolve) => (server.closeAllConnections(), server.close(resolve))),
  });
}
