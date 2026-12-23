'use strict';
const { cleanUrl, requestJson, AppError } = require('./http');

/** Client commun à Sonarr et Radarr (API v3). */
class ArrClient {
  constructor(name, conf) {
    if (!conf?.url || !conf?.apiKey) throw new AppError(`${name} n'est pas configuré. Ouvrez Administration.`, 'NOT_CONFIGURED');
    this.name = name;
    this.base = cleanUrl(conf.url, `Adresse ${name}`) + '/api/v3/';
    this.headers = { 'X-Api-Key': conf.apiKey };
    if (conf.user) this.headers.Authorization = 'Basic ' + Buffer.from(`${conf.user}:${conf.password || ''}`).toString('base64');
  }
  call(method, path, { query, body, timeout } = {}) {
    const url = new URL(this.base + path);
    for (const [k, v] of Object.entries(query || {})) if (v !== undefined && v !== null) url.searchParams.set(k, v);
    return requestJson(this.name, url, { method, body, timeout, headers: this.headers });
  }
  get(path, query, timeout) { return this.call('GET', path, { query, timeout }); }
  post(path, body, timeout) { return this.call('POST', path, { body, timeout }); }
  put(path, body) { return this.call('PUT', path, { body }); }
  del(path, query, body) { return this.call('DELETE', path, { query, body }); }
}

module.exports = { ArrClient };
