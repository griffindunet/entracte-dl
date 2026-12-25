'use strict';
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { AppError, cleanUrl } = require('./http');

const DEFAULTS = {
  radarr: { url: '', apiKey: '', user: '', password: '', profileId: null, rootFolder: '' },
  sonarr: { url: '', apiKey: '', user: '', password: '', profileId: null, rootFolder: '' },
  tmdb: { apiKey: '' },
  general: { tray: true, autostart: false, notifications: true, tutorialDone: false, lastVersion: '' },
  update: { type: 'github', url: '', repo: 'griffindunet/entracte-dl', auto: true },
  pin: null
};
const SCHEMA = 2;
const SECRETS = [['radarr', 'apiKey'], ['radarr', 'password'], ['sonarr', 'apiKey'], ['sonarr', 'password'], ['tmdb', 'apiKey']];
const clone = (x) => JSON.parse(JSON.stringify(x));

function readJson(file, fallback) {
  let text;
  try { text = fs.readFileSync(file, 'utf8'); } catch { return fallback; }
  try { return JSON.parse(text); } catch {
    // Garde le fichier illisible au lieu de l'écraser au prochain enregistrement.
    fs.renameSync(file, `${file}.corrompu-${Date.now()}`);
    return fallback;
  }
}
function writeJson(file, data) {
  fs.writeFileSync(file + '.tmp', JSON.stringify(data, null, 2));
  fs.renameSync(file + '.tmp', file);
}

/** Configuration sur disque. Les secrets sont chiffrés par `vault` (DPAPI de Windows via safeStorage). */
class Store {
  constructor(dir, vault) {
    fs.mkdirSync(dir, { recursive: true });
    this.file = path.join(dir, 'config.json');
    this.vault = vault;
    const raw = readJson(this.file, {});
    this.config = clone(DEFAULTS);
    for (const k of Object.keys(DEFAULTS)) {
      if (k === 'pin') this.config.pin = raw.pin || null;
      else Object.assign(this.config[k], raw[k]);
    }
    // Avant le schéma 2, « aucune source » était la valeur par défaut et non un choix.
    if ((raw.schema || 1) < 2 && this.config.update.type === 'none') Object.assign(this.config.update, { type: DEFAULTS.update.type, repo: DEFAULTS.update.repo });
    for (const [s, f] of SECRETS) {
      const v = this.config[s][f];
      if (!v) continue;
      // Illisible si le fichier vient d'un autre compte Windows : la clé devra être ressaisie.
      try { this.config[s][f] = vault.decrypt(v); } catch { this.config[s][f] = ''; }
    }
  }
  get() { return this.config; }
  save() {
    const out = { schema: SCHEMA, ...clone(this.config) };
    for (const [s, f] of SECRETS) if (out[s][f]) out[s][f] = this.vault.encrypt(out[s][f]);
    writeJson(this.file, out);
  }
  /** Version pour l'interface : jamais de secret, seulement leur présence. */
  public() {
    const out = clone(this.config);
    for (const [s, f] of SECRETS) { out[s][`has_${f}`] = !!out[s][f]; delete out[s][f]; }
    out.pin = !!this.config.pin;
    return out;
  }
  /** Fusionne un formulaire : secret vide = inchangé, null = effacé. */
  merge(section, patch) {
    const cur = this.config[section];
    if (!cur || section === 'pin') throw new AppError('Section inconnue.');
    const next = { ...cur };
    for (const k of Object.keys(cur)) {
      if (!(k in patch)) continue;
      const secret = SECRETS.some(([s, f]) => s === section && f === k);
      if (secret && patch[k] === '') continue;
      next[k] = secret && patch[k] === null ? '' : typeof patch[k] === 'string' ? patch[k].trim() : patch[k];
    }
    if ((section === 'radarr' || section === 'sonarr') && next.url) next.url = cleanUrl(next.url);
    if (section === 'update') validateUpdate(next);
    return next;
  }
  update(section, patch) { this.config[section] = this.merge(section, patch); this.save(); }

  setPin(pin) {
    if (!pin) this.config.pin = null;
    else {
      if (!/^\d{4,12}$/.test(pin)) throw new AppError('Le code doit contenir de 4 à 12 chiffres.');
      const salt = crypto.randomBytes(16);
      this.config.pin = { salt: salt.toString('hex'), hash: crypto.scryptSync(pin, salt, 32).toString('hex') };
    }
    this.save();
  }
  checkPin(pin) {
    const p = this.config.pin;
    if (!p) return true;
    return crypto.timingSafeEqual(crypto.scryptSync(String(pin), Buffer.from(p.salt, 'hex'), 32), Buffer.from(p.hash, 'hex'));
  }
}

function validateUpdate(u) {
  if (u.type === 'github') {
    if (!/^[\w.-]+\/[\w.-]+$/.test(u.repo)) throw new AppError('Indiquez le dépôt sous la forme proprietaire/depot.');
  } else if (u.type === 'generic') {
    u.url = cleanUrl(u.url, 'Adresse de mise à jour');
    const { protocol, hostname } = new URL(u.url);
    // L'installateur n'est pas signé : en HTTP, un tiers sur le réseau pourrait le remplacer.
    if (protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(hostname)) throw new AppError('L\'adresse de mise à jour doit être en https://.');
  } else if (u.type !== 'none') throw new AppError('Source de mise à jour inconnue.');
}

module.exports = { Store, readJson, writeJson };
