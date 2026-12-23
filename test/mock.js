'use strict';
// Faux Radarr et Sonarr en mémoire pour les tests.
const http = require('http');
const KEY = 'cle-test';

function mock(kind, { basePath = '' } = {}) {
  const isMovie = kind === 'movie';
  const catalog = isMovie
    ? [{ title: 'Les Marées', tmdbId: 11, year: 2021, overview: 'Un phare, une tempête.', runtime: 104, genres: ['Drame'], images: [], ratings: { tmdb: { value: 7.4 } } },
       { title: 'Nuit Blanche', tmdbId: 12, year: 2024, overview: 'Une ville sans sommeil.', runtime: 97, genres: ['Thriller'], images: [] }]
    : [{ title: 'Archipel', tvdbId: 21, year: 2020, overview: 'Quatre îles, un secret.', runtime: 50, genres: ['Mystère'], images: [], seasons: [0, 1, 2].map((n) => ({ seasonNumber: n, monitored: true })) }];
  const s = { library: [], log: [], down: false, queue: [], catalog };
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (d) => { raw += d; }).on('end', () => {
      const url = new URL(req.url, 'http://x'), body = raw ? JSON.parse(raw) : null;
      const reply = (code, data) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(data === undefined ? '' : JSON.stringify(data)); };
      if (!url.pathname.startsWith(`${basePath}/api/v3/`)) { res.writeHead(200, { 'Content-Type': 'text/html' }); return res.end('<html>login</html>'); }
      if (req.headers['x-api-key'] !== KEY) return reply(401, { error: 'Unauthorized' });
      if (s.down) return reply(503, { message: 'maintenance' });
      const path = url.pathname.slice(basePath.length + 8), q = url.searchParams;
      if (req.method !== 'GET') s.log.push({ method: req.method, path, query: Object.fromEntries(q), body });
      const idKey = isMovie ? 'tmdbId' : 'tvdbId';
      if (path === 'system/status') return reply(200, { appName: isMovie ? 'Radarr' : 'Sonarr', version: isMovie ? '5.14.0' : '4.0.11' });
      if (path === 'health') return reply(200, isMovie ? [{ type: 'warning', message: 'Un indexeur est indisponible.' }] : []);
      if (path === 'diskspace') return reply(200, [{ path: '/data', freeSpace: 4.1e11, totalSpace: 2e12 }]);
      if (path === 'qualityprofile') return reply(200, [{ id: 1, name: 'Any' }, { id: 4, name: 'HD-1080p' }]);
      if (path === 'rootfolder') return reply(200, [{ path: isMovie ? '/data/films' : '/data/series', freeSpace: 4.1e11 }]);
      if (path === `${kind}/lookup`) {
        const m = /^(tmdb|tvdb):(\d+)$/.exec(q.get('term'));
        return reply(200, m ? catalog.filter((x) => x[idKey] === Number(m[2])) : catalog);
      }
      if (path === kind && req.method === 'GET') return reply(200, q.has(idKey) ? s.library.filter((x) => String(x[idKey]) === q.get(idKey)) : s.library);
      if (path === kind && req.method === 'POST') { const x = { ...body, id: s.library.length + 1, added: new Date().toISOString() }; s.library.push(x); return reply(201, x); }
      if (path.startsWith(`${kind}/`) && req.method === 'PUT') { if (path !== 'movie/editor') Object.assign(s.library.find((x) => x.id === body.id), body); return reply(202, {}); }
      if (path.startsWith(`${kind}/`) && req.method === 'DELETE') { s.library = s.library.filter((x) => String(x.id) !== path.split('/')[1]); return reply(200, {}); }
      if (path === 'command') return reply(201, {});
      if (path === 'release') return reply(200, req.method === 'POST' ? {} : [{ guid: 'g1', indexerId: 3, indexer: 'Indexeur A', title: 'Exemple.2021.1080p.WEB', size: 4.2e9, quality: { quality: { name: 'WEBDL-1080p' } }, languages: [{ name: 'French' }], protocol: 'torrent', seeders: 52, ageHours: 30, rejected: false, rejections: [] },
        { guid: 'g2', indexerId: 3, indexer: 'Indexeur A', title: 'Exemple.2021.CAM', size: 9e8, quality: { quality: { name: 'CAM' } }, languages: [], protocol: 'torrent', seeders: 3, ageHours: 400, rejected: true, rejections: ['Qualité non voulue par le profil'] }]);
      if (path === 'queue') return reply(200, { records: s.queue });
      if (path === 'queue/bulk') { s.queue = s.queue.filter((r) => !body.ids.includes(r.id)); return reply(200, {}); }
      if (path === 'history') return reply(200, { records: isMovie ? [{ id: 1, date: '2026-12-22T20:00:00Z', eventType: 'downloadFolderImported', movie: { title: 'Les Marées' }, quality: { quality: { name: 'WEBDL-1080p' } } }] : [] });
      reply(404, { message: 'NotFound' });
    });
  });
  return new Promise((ok) => server.listen(0, '127.0.0.1', () => ok(Object.assign(s, { url: `http://127.0.0.1:${server.address().port}${basePath}`, close: () => { server.close(); server.closeAllConnections(); } }))));
}
module.exports = { mock, KEY };
