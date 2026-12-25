'use strict';
const { ArrClient } = require('./arr');
const { Tmdb, CATEGORIES } = require('./tmdb');
const { AppError } = require('./http');

const NAMES = { movie: 'Radarr', series: 'Sonarr' };
const KINDS = ['movie', 'series'];

function image(item, type) {
  let url = (item.images || []).find((i) => i.coverType === type)?.remoteUrl;
  if (!url) return null;
  url = url.replace(/^http:/, 'https:');
  return url.replace('image.tmdb.org/t/p/original', `image.tmdb.org/t/p/${type === 'poster' ? 'w342' : 'w1280'}`);
}

function normalize(kind, x) {
  const stats = x.statistics || {};
  const r = x.ratings || {};
  return {
    kind,
    libraryId: x.id || null,
    tmdbId: x.tmdbId || null,
    tvdbId: x.tvdbId || null,
    title: x.title,
    year: x.year || null,
    overview: x.overview || '',
    poster: image(x, 'poster'),
    backdrop: image(x, 'fanart'),
    rating: r.tmdb?.value || r.imdb?.value || r.value || null,
    runtime: x.runtime || null,
    genres: x.genres || [],
    status: x.status || null,
    added: x.added || null,
    monitored: !!x.monitored,
    size: stats.sizeOnDisk || x.sizeOnDisk || 0,
    have: kind === 'movie' ? (x.hasFile ? 1 : 0) : stats.episodeFileCount || 0,
    total: kind === 'movie' ? 1 : stats.episodeCount || 0,
    qualityProfileId: x.qualityProfileId || null,
    seasons: kind === 'series'
      ? (x.seasons || []).map((s) => ({
          number: s.seasonNumber, monitored: !!s.monitored,
          have: s.statistics?.episodeFileCount || 0,
          total: s.statistics?.totalEpisodeCount || 0
        })).sort((a, b) => a.number - b.number)
      : []
  };
}

class Service {
  /** @param getConfig renvoie la configuration avec les secrets en clair (processus principal uniquement) */
  constructor(getConfig, { tmdbBase } = {}) { this.getConfig = getConfig; this.tmdbBase = tmdbBase; }

  client(kind) {
    if (!KINDS.includes(kind)) throw new AppError('Type de média inconnu.');
    return new ArrClient(NAMES[kind], this.getConfig()[kind === 'movie' ? 'radarr' : 'sonarr']);
  }
  tmdb() {
    const key = this.getConfig().tmdb.apiKey;
    // Même client tant que la clé ne change pas, pour garder son cache.
    if (this.tmdbClient?.key !== key) this.tmdbClient = key ? new Tmdb(key, this.tmdbBase) : null;
    return this.tmdbClient;
  }
  configured(kind) { const c = this.getConfig()[kind === 'movie' ? 'radarr' : 'sonarr']; return !!(c.url && c.apiKey); }

  /** Interroge les services configurés ; la panne de l'un n'empêche pas l'autre de répondre. */
  async both(fn) {
    const kinds = KINDS.filter((k) => this.configured(k));
    if (!kinds.length) throw new AppError('Aucun serveur configuré. Ouvrez Administration.', 'NOT_CONFIGURED');
    const results = await Promise.allSettled(kinds.map((k) => fn(this.client(k), k)));
    return {
      parts: results.map((r) => (r.status === 'fulfilled' ? r.value : [])),
      errors: results.filter((r) => r.status === 'rejected').map((r) => r.reason.message)
    };
  }

  async search(term) {
    term = String(term || '').trim();
    if (!term) return { items: [], errors: [] };
    const { parts, errors } = await this.both(async (c, kind) =>
      (await c.get(kind === 'movie' ? 'movie/lookup' : 'series/lookup', { term }, 60000)).slice(0, 30).map((x) => normalize(kind, x)));
    // Alterne films et séries pour garder les meilleurs résultats des deux en tête.
    const items = [];
    for (let i = 0; i < Math.max(0, ...parts.map((p) => p.length)); i++) for (const p of parts) if (p[i]) items.push(p[i]);
    return { items, errors };
  }

  async discover() {
    const tmdb = this.tmdb();
    if (tmdb) return { source: 'tmdb', sections: await tmdb.discover(), errors: [] };
    const { items, errors } = await this.library();
    const recent = [...items].sort((a, b) => String(b.added).localeCompare(String(a.added)));
    return {
      source: 'library', errors,
      sections: [
        { title: 'Films ajoutés récemment', items: recent.filter((i) => i.kind === 'movie').slice(0, 18) },
        { title: 'Séries ajoutées récemment', items: recent.filter((i) => i.kind === 'series').slice(0, 18) }
      ].filter((s) => s.items.length)
    };
  }

  /** Sorties d'une période de 42 jours au plus (une page de mois). */
  async calendar({ from, to, category, page }) {
    const time = (d) => (/^\d{4}-\d{2}-\d{2}$/.test(d) ? Date.parse(`${d}T00:00:00Z`) : NaN);
    const days = (time(to) - time(from)) / 86400000;
    if (!(days >= 0 && days < 42)) throw new AppError('Période invalide.');
    if (!CATEGORIES.includes(category)) throw new AppError('Catégorie inconnue.');
    const tmdb = this.tmdb();
    if (!tmdb) throw new AppError('Le calendrier a besoin d\'une clé TMDB.', 'NO_TMDB');
    return tmdb.calendar({ from, to, category, page: Math.max(1, Math.trunc(Number(page)) || 1) });
  }

  async library() {
    const { parts, errors } = await this.both(async (c, kind) => (await c.get(kind, undefined, 60000)).map((x) => normalize(kind, x)));
    return { items: parts.flat().sort((a, b) => a.title.localeCompare(b.title, 'fr')), errors };
  }

  async options(kind) {
    const c = this.client(kind);
    const [profiles, folders] = await Promise.all([c.get('qualityprofile'), c.get('rootfolder')]);
    const def = this.getConfig()[kind === 'movie' ? 'radarr' : 'sonarr'];
    return {
      profiles: profiles.map((p) => ({ id: p.id, name: p.name })),
      folders: folders.map((f) => ({ path: f.path, free: f.freeSpace })),
      defaultProfile: profiles.some((p) => p.id === def.profileId) ? def.profileId : profiles[0]?.id,
      defaultFolder: folders.some((f) => f.path === def.rootFolder) ? def.rootFolder : folders[0]?.path
    };
  }

  async lookupOne(kind, ref) {
    const id = Number(kind === 'movie' ? ref.tmdbId : ref.tvdbId);
    if (!id) throw new AppError('Identifiant du média manquant.');
    const c = this.client(kind);
    const list = await c.get(kind === 'movie' ? 'movie/lookup' : 'series/lookup', { term: `${kind === 'movie' ? 'tmdb' : 'tvdb'}:${id}` }, 60000);
    const found = list.find((x) => (kind === 'movie' ? x.tmdbId : x.tvdbId) === id);
    if (!found) throw new AppError(`${NAMES[kind]} ne trouve pas ce titre.`);
    return found;
  }

  async inLibrary(kind, ref) {
    const key = kind === 'movie' ? 'tmdbId' : 'tvdbId';
    const list = await this.client(kind).get(kind, { [key]: ref[key] });
    return list.find((x) => x[key] === Number(ref[key])) || null;
  }

  async details(ref) {
    const { kind } = ref;
    const tmdb = this.tmdb();
    if (kind === 'series' && !ref.tvdbId) {
      if (!tmdb) throw new AppError('Identifiant TVDB manquant.');
      ref = { ...ref, tvdbId: await tmdb.tvdbId(ref.tmdbId) };
      if (!ref.tvdbId) throw new AppError('Cette série n\'existe pas sur TVDB : Sonarr ne peut pas la télécharger.');
    }
    const [existing, options, local] = await Promise.all([
      this.inLibrary(kind, ref),
      this.options(kind),
      tmdb ? tmdb.localized(kind, ref).catch(() => null) : null
    ]);
    const item = normalize(kind, existing || (await this.lookupOne(kind, ref)));
    if (local) for (const k of ['title', 'overview', 'poster', 'backdrop']) if (local[k]) item[k] = local[k];
    return { item, options };
  }

  /**
   * Ajoute le titre s'il manque puis lance la recherche. Sans risque à répéter :
   * un titre déjà présent est seulement surveillé et recherché de nouveau.
   */
  async download(req) {
    const { kind, search = true } = req;
    const c = this.client(kind);
    const existing = await this.inLibrary(kind, req);
    const seasons = (req.seasons || []).map(Number);
    if (kind === 'series' && !seasons.length) throw new AppError('Choisissez au moins une saison.');

    if (!existing) {
      const x = await this.lookupOne(kind, req);
      const qualityProfileId = Number(req.qualityProfileId);
      if (!qualityProfileId || !req.rootFolderPath) throw new AppError('Choisissez une qualité et un dossier.');
      const body = { ...x, id: 0, qualityProfileId, rootFolderPath: req.rootFolderPath, monitored: true };
      if (kind === 'movie') {
        body.minimumAvailability = 'released';
        body.addOptions = { searchForMovie: search };
      } else {
        body.seasonFolder = true;
        body.languageProfileId = x.languageProfileId || 1; // exigé par Sonarr v3, ignoré par v4
        body.seasons = x.seasons.map((s) => ({ ...s, monitored: seasons.includes(s.seasonNumber) }));
        body.addOptions = { searchForMissingEpisodes: search, ignoreEpisodesWithFiles: false, ignoreEpisodesWithoutFiles: false };
      }
      const created = await c.post(kind, body, 60000);
      return { libraryId: created.id, message: search ? 'Ajouté, recherche lancée.' : 'Ajouté.' };
    }

    if (kind === 'movie') {
      if (!existing.monitored) await c.put('movie/editor', { movieIds: [existing.id], monitored: true });
      if (search) await c.post('command', { name: 'MoviesSearch', movieIds: [existing.id] });
    } else {
      const missing = existing.seasons.some((s) => seasons.includes(s.seasonNumber) && !s.monitored);
      if (missing || !existing.monitored) {
        await c.put(`series/${existing.id}`, {
          ...existing, monitored: true,
          seasons: existing.seasons.map((s) => (seasons.includes(s.seasonNumber) ? { ...s, monitored: true } : s))
        });
      }
      if (search) for (const n of seasons) await c.post('command', { name: 'SeasonSearch', seriesId: existing.id, seasonNumber: n });
    }
    return { libraryId: existing.id, message: search ? 'Recherche lancée.' : 'Déjà dans la bibliothèque.' };
  }

  async releases({ kind, libraryId, season }) {
    const query = kind === 'movie' ? { movieId: Number(libraryId) } : { seriesId: Number(libraryId), seasonNumber: Number(season) };
    const list = await this.client(kind).get('release', query, 180000);
    return list.map((r) => ({
      guid: r.guid, indexerId: r.indexerId, indexer: r.indexer, title: r.title, size: r.size,
      quality: r.quality?.quality?.name || '?', languages: (r.languages || []).map((l) => l.name),
      protocol: r.protocol, seeders: r.seeders ?? null, ageHours: r.ageHours || 0,
      rejected: !!r.rejected, rejections: (r.rejections || []).map((x) => (typeof x === 'string' ? x : x.reason))
    }));
  }
  async grab({ kind, guid, indexerId }) {
    await this.client(kind).post('release', { guid, indexerId }, 60000);
    return { message: 'Envoyé au client de téléchargement.' };
  }

  async queue() {
    const { parts, errors } = await this.both(async (c, kind) => {
      const q = await c.get('queue', { page: 1, pageSize: 500, includeMovie: true, includeSeries: true, includeEpisode: true });
      const groups = new Map();
      for (const r of q.records) {
        // Un pack de saison donne une ligne par épisode pour un seul téléchargement.
        const key = r.downloadId || `id-${r.id}`;
        if (!groups.has(key)) {
          groups.set(key, {
            kind, ids: [], episodes: [],
            title: (kind === 'movie' ? r.movie?.title : r.series?.title) || r.title,
            release: r.title, size: r.size || 0, left: r.sizeleft || 0, timeleft: r.timeleft || null,
            status: r.status, state: r.trackedDownloadState || null, health: r.trackedDownloadStatus || null,
            client: r.downloadClient || '', quality: r.quality?.quality?.name || '',
            error: [r.errorMessage, ...(r.statusMessages || []).flatMap((m) => m.messages || [])].filter(Boolean).join(' ')
          });
        }
        const g = groups.get(key);
        g.ids.push(r.id);
        if (r.episode) g.episodes.push(`S${String(r.episode.seasonNumber).padStart(2, '0')}E${String(r.episode.episodeNumber).padStart(2, '0')}`);
      }
      return [...groups.values()];
    });
    return { items: parts.flat(), errors };
  }
  async removeQueue({ kind, ids, blocklist }) {
    await this.client(kind).del('queue/bulk', { removeFromClient: true, blocklist: !!blocklist }, { ids: ids.map(Number) });
    return { message: 'Téléchargement annulé.' };
  }

  async history(pageSize = 40) {
    const { parts, errors } = await this.both(async (c, kind) => {
      const h = await c.get('history', { page: 1, pageSize, sortKey: 'date', sortDirection: 'descending', includeMovie: true, includeSeries: true, includeEpisode: true });
      return h.records.map((r) => ({
        kind, id: r.id, date: r.date, event: r.eventType,
        title: (kind === 'movie' ? r.movie?.title : r.series?.title) || r.sourceTitle,
        episode: r.episode ? `S${String(r.episode.seasonNumber).padStart(2, '0')}E${String(r.episode.episodeNumber).padStart(2, '0')}` : '',
        quality: r.quality?.quality?.name || ''
      }));
    });
    return { items: parts.flat().sort((a, b) => b.date.localeCompare(a.date)), errors };
  }

  async removeFromLibrary({ kind, libraryId, deleteFiles }) {
    await this.client(kind).del(`${kind}/${Number(libraryId)}`, { deleteFiles: !!deleteFiles });
    return { message: deleteFiles ? 'Titre et fichiers supprimés.' : 'Titre retiré, fichiers conservés.' };
  }

  async serverStatus(kind) {
    const c = this.client(kind);
    const [status, health, disks] = await Promise.all([c.get('system/status'), c.get('health'), c.get('diskspace')]);
    return {
      version: status.version,
      health: health.map((h) => ({ type: h.type, message: h.message })),
      disks: disks.map((d) => ({ path: d.path, free: d.freeSpace, total: d.totalSpace }))
    };
  }
  async command(kind, name) {
    if (!['RssSync', 'RefreshMonitoredDownloads', 'Backup'].includes(name)) throw new AppError('Commande inconnue.');
    await this.client(kind).post('command', { name });
    return { message: 'Commande envoyée.' };
  }
}

/** Vérifie des réglages avant de les enregistrer. */
async function testServer(kind, conf) {
  const s = await new ArrClient(NAMES[kind], conf).get('system/status', undefined, 15000);
  if (s?.appName && s.appName !== NAMES[kind]) throw new AppError(`Cette adresse est celle de ${s.appName}, pas de ${NAMES[kind]}.`);
  if (!s?.version) throw new AppError(`Réponse inattendue : est-ce bien ${NAMES[kind]} ?`);
  return { message: `Connexion réussie, ${NAMES[kind]} ${s.version}.` };
}
async function testTmdb(key, base) {
  if (!key) throw new AppError('Entrez une clé TMDB.');
  await new Tmdb(key, base).get('configuration');
  return { message: 'Clé TMDB valide.' };
}

module.exports = { Service, testServer, testTmdb, normalize };
