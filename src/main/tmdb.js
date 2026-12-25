'use strict';
const { requestJson } = require('./http');

const IMG = 'https://image.tmdb.org/t/p/';

const API = 'https://api.themoviedb.org/3/';
const HOUR = 3600 * 1000;
// Talk-shows, journaux, feuilletons quotidiens et téléréalité noieraient les vraies sorties.
const TV_NOISE = '10763,10764,10766,10767';

/** Applique fn à chaque élément, 10 à la fois ; un échec isolé est ignoré, un échec total est signalé. */
async function mapLimit(list, fn) {
  const out = [], errors = []; let next = 0;
  await Promise.all(Array.from({ length: Math.min(10, list.length) }, async () => {
    while (next < list.length) { const x = list[next++]; try { out.push(...await fn(x)); } catch (e) { errors.push(e); } }
  }));
  if (errors.length && errors.length === list.length) throw errors[0];
  return out;
}
const unique = (list) => [...new Map(list.map((x) => [x.id, x])).values()];

class Tmdb {
  constructor(key, base = API) { this.key = key; this.base = base; this.cache = new Map(); }
  async cached(path, query) {
    const id = path + JSON.stringify(query || {}), hit = this.cache.get(id);
    if (hit && Date.now() - hit.at < HOUR) return hit.data;
    const data = await this.get(path, query);
    if (this.cache.size > 1500) this.cache.clear();
    this.cache.set(id, { at: Date.now(), data });
    return data;
  }
  get(path, query = {}) {
    const url = new URL(this.base + path);
    url.searchParams.set('language', 'fr-FR');
    for (const [k, v] of Object.entries(query)) url.searchParams.set(k, v);
    const headers = {};
    // Les deux formats fournis par TMDB : jeton v4 (JWT) ou clé v3.
    if (this.key.startsWith('eyJ')) headers.Authorization = `Bearer ${this.key}`;
    else url.searchParams.set('api_key', this.key);
    return requestJson('TMDB', url, { headers, timeout: 15000 });
  }
  static card(x, forced) {
    const kind = (forced || x.media_type) === 'movie' ? 'movie' : 'series';
    return {
      kind, tmdbId: x.id, tvdbId: null,
      title: x.title || x.name,
      year: Number((x.release_date || x.first_air_date || '').slice(0, 4)) || null,
      overview: x.overview || '',
      poster: x.poster_path ? `${IMG}w342${x.poster_path}` : null,
      rating: x.vote_average || null
    };
  }
  async discover() {
    const [trend, movies, tv] = await Promise.all([
      this.get('trending/all/week'), this.get('movie/popular', { region: 'FR' }), this.get('trending/tv/week')
    ]);
    const pick = (r, kind) => r.results.filter((x) => kind || ['movie', 'tv'].includes(x.media_type)).slice(0, 18).map((x) => Tmdb.card(x, kind));
    return [
      { title: 'Tendances de la semaine', items: pick(trend) },
      { title: 'Films populaires', items: pick(movies, 'movie') },
      { title: 'Séries du moment', items: pick(tv, 'tv') }
    ];
  }
  /** Sorties réelles entre deux dates incluses (AAAA-MM-JJ) : cinéma, numérique et épisodes. */
  async calendar(from, to) {
    const inside = (d) => d >= from && d <= to;
    const movies = (region, types) => this.cached('discover/movie', { region, with_release_type: types, 'release_date.gte': from, 'release_date.lte': to, sort_by: 'popularity.desc' });
    const tv = (page) => this.cached('discover/tv', { 'air_date.gte': from, 'air_date.lte': to, timezone: 'Europe/Paris', without_genres: TV_NOISE, sort_by: 'popularity.desc', page });
    const [cinema, digitalFr, digitalUs, ...shows] = await Promise.all([movies('FR', '2|3'), movies('FR', '4'), movies('US', '4'), tv(1), tv(2)]);

    const [films, episodes] = await Promise.all([
      // La liste ne dit pas à quel pays ni à quel type correspond la date : on lit le détail de chaque film.
      mapLimit(unique([cinema, digitalFr, digitalUs].flatMap((r) => r.results)), async (m) => {
        const { results } = await this.cached(`movie/${m.id}/release_dates`);
        const dates = (country, types) => (results.find((r) => r.iso_3166_1 === country)?.release_dates || [])
          .filter((d) => types.includes(d.type)).map((d) => d.release_date.slice(0, 10)).sort();
        const base = { ...Tmdb.card(m, 'movie'), popularity: m.popularity || 0 }, out = [];
        const theater = dates('FR', [2, 3]).find(inside);
        if (theater) out.push({ ...base, date: theater, type: 'cinema', label: 'Cinéma' });
        const fr = dates('FR', [4]);
        // Sans date française connue, la date américaine donne la meilleure indication.
        const digital = (fr.length ? fr : dates('US', [4])).find(inside);
        if (digital) out.push({ ...base, date: digital, type: 'digital', label: fr.length ? 'Numérique' : 'Numérique (États-Unis)' });
        return out;
      }),
      mapLimit(unique(shows.flatMap((r) => r.results)), async (s) => {
        const show = await this.cached(`tv/${s.id}`);
        const seasons = new Set([show.last_episode_to_air, show.next_episode_to_air].filter(Boolean).map((e) => e.season_number));
        const days = new Map();
        for (const n of seasons) {
          for (const e of (await this.cached(`tv/${s.id}/season/${n}`)).episodes || []) {
            if (e.air_date && inside(e.air_date)) days.set(e.air_date, [...(days.get(e.air_date) || []), e]);
          }
        }
        return [...days].map(([date, eps]) => {
          const pad = (n) => String(n).padStart(2, '0'), a = eps[0], z = eps.at(-1);
          const premiere = a.episode_number === 1 && a.season_number > 0 ? (a.season_number === 1 ? 'Nouvelle série' : 'Nouvelle saison') : '';
          return { ...Tmdb.card(s, 'tv'), popularity: s.popularity || 0, date, type: 'series', premiere, season: a.season_number,
            label: `S${pad(a.season_number)}E${pad(a.episode_number)}${eps.length > 1 ? ` à ${z.season_number === a.season_number ? '' : `S${pad(z.season_number)}`}E${pad(z.episode_number)}` : ''}` };
        });
      })
    ]);
    return [...films, ...episodes].sort((a, b) => a.date.localeCompare(b.date) || b.popularity - a.popularity);
  }
  async tvdbId(tmdbId) { return (await this.get(`tv/${Number(tmdbId)}/external_ids`)).tvdb_id || null; }
  /** Titre, résumé et images en français. */
  async localized(kind, { tmdbId, tvdbId }) {
    let id = tmdbId;
    if (!id && kind === 'series' && tvdbId) id = (await this.get(`find/${Number(tvdbId)}`, { external_source: 'tvdb_id' })).tv_results?.[0]?.id;
    if (!id) return null;
    const x = await this.get(`${kind === 'movie' ? 'movie' : 'tv'}/${Number(id)}`);
    const card = Tmdb.card(x, kind === 'movie' ? 'movie' : 'tv');
    return { title: card.title, overview: card.overview, poster: card.poster, backdrop: x.backdrop_path ? `${IMG}w1280${x.backdrop_path}` : null };
  }
}

module.exports = { Tmdb };
