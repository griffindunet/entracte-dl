'use strict';
const { test, before, after, beforeEach } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs'), os = require('os'), path = require('path');
const { mock, mockTmdb, KEY } = require('./mock');
const { Service, testServer } = require('../src/main/service');
const { Store } = require('../src/main/store');
const { Scheduler } = require('../src/main/scheduler');

let radarr, sonarr, service, conf;
const vault = { encrypt: (s) => 'enc:' + Buffer.from(s).toString('hex'), decrypt: (s) => Buffer.from(s.slice(4), 'hex').toString() };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'dlapp-'));
before(async () => { radarr = await mock('movie'); sonarr = await mock('series', { basePath: '/sonarr' }); });
after(() => { radarr.close(); sonarr.close(); });
beforeEach(() => {
  for (const s of [radarr, sonarr]) Object.assign(s, { library: [], log: [], down: false, queue: [] });
  conf = { radarr: { url: radarr.url, apiKey: KEY }, sonarr: { url: sonarr.url, apiKey: KEY }, tmdb: { apiKey: '' } };
  service = new Service(() => conf);
});
const movie = { kind: 'movie', tmdbId: 11, qualityProfileId: 4, rootFolderPath: '/data/films' };
const series = { kind: 'series', tvdbId: 21, qualityProfileId: 4, rootFolderPath: '/data/series', seasons: [2] };

test('la recherche réunit films et séries', async () => {
  const r = await service.search('x');
  assert.deepEqual(r.items.map((i) => i.kind), ['movie', 'series', 'movie']);
});
test('un service en panne n\'empêche pas l\'autre', async () => {
  sonarr.down = true;
  const r = await service.search('x');
  assert.equal(r.items.length, 2); assert.equal(r.errors.length, 1);
});
test('film : ajout puis simple relance si déjà présent', async () => {
  await service.download(movie);
  assert.equal(radarr.log[0].body.addOptions.searchForMovie, true);
  assert.equal(radarr.log[0].body.qualityProfileId, 4);
  await service.download(movie);
  assert.equal(radarr.library.length, 1);
  assert.deepEqual(radarr.log[1].body, { name: 'MoviesSearch', movieIds: [1] });
});
test('série : seules les saisons choisies sont surveillées', async () => {
  await service.download(series);
  assert.deepEqual(sonarr.library[0].seasons.map((s) => s.monitored), [false, false, true]);
  await service.download({ ...series, seasons: [1] });
  assert.deepEqual(sonarr.library[0].seasons.map((s) => s.monitored), [false, true, true]);
  assert.deepEqual(sonarr.log.at(-1).body, { name: 'SeasonSearch', seriesId: 1, seasonNumber: 1 });
});
test('file : un pack de saison donne une seule ligne', async () => {
  sonarr.queue = [1, 2].map((n) => ({ id: n, downloadId: 'A', title: 'pack', size: 10, sizeleft: 5, status: 'downloading', series: { title: 'Archipel' }, episode: { seasonNumber: 1, episodeNumber: n } }));
  const { items } = await service.queue();
  assert.equal(items.length, 1); assert.deepEqual(items[0].ids, [1, 2]);
  await service.removeQueue(items[0]);
  assert.equal(sonarr.queue.length, 0);
});
test('messages d\'erreur de connexion', async () => {
  await assert.rejects(testServer('movie', { url: radarr.url, apiKey: 'faux' }), /clé API/);
  await assert.rejects(testServer('series', { url: radarr.url, apiKey: KEY }), /celle de Radarr/);
  await assert.rejects(testServer('series', { url: sonarr.url.replace('/sonarr', ''), apiKey: KEY }), /page web/);
  await assert.rejects(testServer('movie', { url: 'http://127.0.0.1:1', apiKey: KEY }), /injoignable/);
});
test('secrets chiffrés sur disque et absents de l\'interface', () => {
  const dir = tmp(), s = new Store(dir, vault);
  s.update('radarr', { url: 'https://r.test/', apiKey: 'SECRET42' });
  s.update('radarr', { url: 'https://r2.test', apiKey: '' });
  assert.ok(!fs.readFileSync(path.join(dir, 'config.json'), 'utf8').includes('SECRET42'));
  assert.ok(!JSON.stringify(s.public()).includes('SECRET42'));
  const again = new Store(dir, vault).get().radarr;
  assert.equal(again.apiKey, 'SECRET42'); assert.equal(again.url, 'https://r2.test');
});
test('code d\'administration et source de mise à jour', () => {
  const s = new Store(tmp(), vault);
  assert.throws(() => s.setPin('12'));
  s.setPin('1234');
  assert.equal(s.checkPin('0000'), false); assert.equal(s.checkPin('1234'), true);
  assert.throws(() => s.update('update', { type: 'generic', url: 'http://exemple.fr' }), /https/);
  s.update('update', { type: 'github', repo: 'moi/app' });
});
test('source de mise à jour : dépôt officiel par défaut, choix « aucune » respecté', () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'config.json'), JSON.stringify({ update: { type: 'none', url: '', repo: '', auto: true } }));
  const s = new Store(dir, vault);
  assert.equal(s.get().update.repo, 'griffindunet/entracte-dl'); assert.equal(s.get().update.type, 'github');
  s.update('update', { type: 'none' });
  assert.equal(new Store(dir, vault).get().update.type, 'none');
});
test('calendrier : vraies dates par pays et par type, épisodes regroupés, cache', async () => {
  const days = ['21', '22', '23', '24', '25', '26', '27'].map((d) => `2026-12-${d}`);
  const tmdb = await mockTmdb(days);
  try {
    await assert.rejects(service.calendar(days[0]), { code: 'NO_TMDB' });
    conf.tmdb.apiKey = KEY;
    const s = new Service(() => conf, { tmdbBase: tmdb.url });
    const list = await s.calendar(days[0]);
    assert.deepEqual(list.map((i) => [i.date, i.title, i.label, i.premiere || '']), [
      [days[0], 'Archipel', 'S02E01 à E02', 'Nouvelle saison'], [days[2], 'Grand Large', 'Cinéma', ''],
      [days[4], 'Signal Perdu', 'Numérique (États-Unis)', ''], [days[6], 'Archipel', 'S02E03', '']]);
    const hits = tmdb.hits;
    await s.calendar(days[0]);
    assert.ok(tmdb.hits - hits <= 1); // seule la fiche en erreur est redemandée
    await assert.rejects(s.calendar('hier'), /invalide/);
  } finally { tmdb.close(); }
});
test('programmation : attente, reprise réseau, rattrapage après fermeture', async () => {
  const dir = tmp(); let now = 1e12;
  const done = [], make = () => new Scheduler(dir, (r) => service.download(r), { now: () => now, onDone: (j) => done.push(j.status) });
  const a = make();
  a.add({ request: movie, title: 'Les Marées', runAt: now + 3600e3 });
  await a.tick(); assert.equal(radarr.library.length, 0);
  assert.throws(() => a.add({ request: movie, title: 'x', runAt: now - 3600e3 }), /passée/);
  now += 7200e3; radarr.down = true;
  const b = make();
  await b.tick(); assert.equal(b.list()[0].status, 'pending'); assert.equal(b.list()[0].attempts, 1);
  radarr.down = false; await b.tick(); assert.equal(radarr.library.length, 0);
  now += 300e3; await b.tick();
  assert.equal(radarr.library.length, 1); assert.deepEqual(done, ['done']);
});
