// Fonction Supabase « cinetpay » : /functions/v1/cinetpay/<config|start|check|notify>.
// Déployer sans vérification JWT (CinetPay appelle notify sans clé) :
//   supabase functions deploy cinetpay --no-verify-jwt
// Secrets : supabase secrets set CINETPAY_API_KEY=… CINETPAY_API_PASSWORD=… SITE_URL=https://…
import { createCinetPay, createPaymentHandler } from './core.js';

const env = Deno.env.toObject();
const KEY = env.SUPABASE_SERVICE_ROLE_KEY;

async function rpc(name: string, params: Record<string, unknown>) {
  const res = await fetch(`${env.SUPABASE_URL}/rest/v1/rpc/${name}`, {
    method: 'POST',
    headers: { apikey: KEY, Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(params),
  });
  const body = await res.json();
  if (!res.ok) throw new Error(body?.message ?? 'network');
  return body;
}

const handle = createPaymentHandler({
  rpc,
  cinetpay: createCinetPay({
    apiKey: env.CINETPAY_API_KEY,
    apiPassword: env.CINETPAY_API_PASSWORD,
    baseUrl: env.CINETPAY_BASE_URL,
    country: env.CINETPAY_COUNTRY || 'CI',
    channel: env.CINETPAY_CHANNEL || 'PUSH',
  }),
  siteUrl: (env.SITE_URL ?? '').replace(/\/+$/, ''),
  notifyUrl: `${env.SUPABASE_URL}/functions/v1/cinetpay/notify`,
});

const headers = {
  'Access-Control-Allow-Origin': env.SITE_URL || '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, content-type',
  'Content-Type': 'application/json',
};

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers });
  const action = new URL(req.url).pathname.split('/').filter(Boolean).pop() ?? '';
  const text = await req.text();
  let body: Record<string, unknown> = {};
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = Object.fromEntries(new URLSearchParams(text)); // notification envoyée en formulaire
  }
  try {
    return new Response(JSON.stringify(await handle(action, body)), { headers });
  } catch (e) {
    return new Response(JSON.stringify({ message: (e as Error).message }), { status: 400, headers });
  }
});
