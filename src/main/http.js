'use strict';

class AppError extends Error {
  constructor(message, code = 'ERROR') { super(message); this.code = code; }
}

function cleanUrl(input, label = 'Adresse') {
  const raw = String(input || '').trim().replace(/\/+$/, '').replace(/\/api(\/v3)?$/i, '');
  let url;
  try { url = new URL(raw); } catch { throw new AppError(`${label} invalide : elle doit commencer par http:// ou https://`); }
  if (!['http:', 'https:'].includes(url.protocol)) throw new AppError(`${label} invalide : elle doit commencer par http:// ou https://`);
  if (url.username || url.password) throw new AppError(`${label} : mettez l'identifiant et le mot de passe dans les champs prévus, pas dans l'adresse.`);
  return (url.origin + url.pathname).replace(/\/+$/, '');
}

const NETWORK = {
  ECONNREFUSED: 'connexion refusée (service arrêté ou mauvais port)',
  ENOTFOUND: 'nom de domaine introuvable',
  EAI_AGAIN: 'nom de domaine introuvable (DNS ou connexion Internet)',
  ECONNRESET: 'connexion coupée par le serveur',
  ETIMEDOUT: 'aucune réponse du serveur (pare-feu ?)',
  UND_ERR_CONNECT_TIMEOUT: 'aucune réponse du serveur (pare-feu ?)',
  CERT_HAS_EXPIRED: 'certificat HTTPS expiré',
  DEPTH_ZERO_SELF_SIGNED_CERT: 'certificat HTTPS auto-signé, non reconnu',
  SELF_SIGNED_CERT_IN_CHAIN: 'certificat HTTPS auto-signé, non reconnu',
  UNABLE_TO_VERIFY_LEAF_SIGNATURE: 'certificat HTTPS incomplet',
  ERR_TLS_CERT_ALTNAME_INVALID: 'le certificat HTTPS ne correspond pas à ce domaine'
};

async function requestJson(name, url, { method = 'GET', headers = {}, body, timeout = 30000 } = {}) {
  let res, text;
  try {
    res = await fetch(url, {
      method,
      // Une redirection suivie enverrait la clé API vers un autre hôte.
      redirect: 'manual',
      headers: { Accept: 'application/json', ...(body === undefined ? {} : { 'Content-Type': 'application/json' }), ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
      signal: AbortSignal.timeout(timeout)
    });
    text = await res.text();
  } catch (e) {
    const code = e.cause?.code || e.cause?.errors?.[0]?.code;
    const why = e.name === 'TimeoutError' ? 'délai dépassé' : NETWORK[code] || code || e.message;
    throw new AppError(`${name} injoignable : ${why}.`, 'NETWORK');
  }
  if (res.status >= 300 && res.status < 400) {
    let target = '';
    try { const t = new URL(res.headers.get('location'), url); target = ` vers ${t.origin}${t.pathname}`; } catch { /* sans cible */ }
    throw new AppError(`${name} redirige${target}. Vérifiez l'adresse (https, sous-dossier comme /sonarr).`);
  }
  let data = null;
  if (text) { try { data = JSON.parse(text); } catch { /* géré plus bas */ } }
  if (!res.ok) {
    if (res.status === 401 || res.status === 403) throw new AppError(`${name} refuse l'accès : clé API ou identifiants incorrects.`, 'AUTH');
    const detail = Array.isArray(data)
      ? data.map((x) => x.errorMessage).filter(Boolean).join(' ')
      : data?.message || data?.status_message || '';
    throw new AppError(`${name} a répondu ${res.status}${detail ? ` : ${detail}` : ''}.`, res.status >= 500 ? 'NETWORK' : `HTTP_${res.status}`);
  }
  if (text && data === null) throw new AppError(`${name} a renvoyé une page web au lieu de données. Vérifiez l'adresse.`);
  return data;
}

module.exports = { AppError, cleanUrl, requestJson };
