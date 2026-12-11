/** Réglages CinetPay : .env.local sur cet ordinateur, réglages de l’hébergeur en ligne. Jamais envoyés au navigateur. Sans clé : paiement simulé. */
export function cinetpayFromEnv(env = process.env) {
  return { apiKey: env.CINETPAY_API_KEY, apiPassword: env.CINETPAY_API_PASSWORD, baseUrl: env.CINETPAY_BASE_URL, country: env.CINETPAY_COUNTRY || 'CI', channel: env.CINETPAY_CHANNEL || 'PUSH' };
}
