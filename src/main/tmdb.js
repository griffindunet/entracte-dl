'use strict';
const { requestJson } = require('./http');

const IMG = 'https://image.tmdb.org/t/p/';

const API = 'https://api.themoviedb.org/3/';
const HOUR = 3600 * 1000;
// Catégories d'émissions, d'après les genres TMDB. « series » regroupe tout le reste.
const TV_GENRES = { reality: 10764, talk: 10767, news: 10763, soap: 10766, documentary: 99 };
const TV_LABELS = { reality: 'Téléréalité', talk: 'Talk-show', news: 'Actualités', soap: 'Feuilleton', documentary: 'Documentaire', series: 'Série' };
const CATEGORIES = ['all', 'cinema', 'digital', 'premiere', 'series', ...Object.keys(TV_GENRES)];
const TV_PAGES = 3; // pages d'émissions par lot (20 titres chacune)
const tvCategory = (x) => Object.keys(TV_GENRES).find((k) => (x.genre_ids || []).includes(TV_GENRES[k])) || 'series';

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
  /** `pick` ne garde que l'utile : la fiche d'une saison pèse parfois plusieurs centaines de Ko. */
  async cached(path, query, pick = (x) => x) {
    const id = path + JSON.stringify(query || {}), hit = this.cache.get(id);
    if (hit && Date.now() - hit.at < HOUR) return hit.data;
    const data = pick(await this.get(path, query));
    if (this.cache.size > 6000) this.cache.clear();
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
  /**
   * Sorties réelles entre deux dates incluses (AAAA-MM-JJ), par lots du plus au moins populaire.
   * `more` indique qu'un lot suivant existe.
   */
  async calendar({ from, to, category = 'all', page = 1 }) {
    const inside = (d) => d >= from && d <= to;
    const wants = (...c) => category === 'all' || c.includes(category);
    let more = false;
    const list = async (path, query, n) => {
      const r = await this.cached(path, { ...query, sort_by: 'popularity.desc', page: n });
      // TMDB refuse d'aller au-delà de la page 500.
      return { results: r.results, last: n >= Math.min(r.total_pages || 1, 500) };
    };
    const movies = (region, types) => list('discover/movie', { region, with_release_type: types, 'release_date.gte': from, 'release_date.lte': to }, page);
    const tvQuery = { 'air_date.gte': from, 'air_date.lte': to, timezone: 'Europe/Paris' };
    if (TV_GENRES[category]) tvQuery.with_genres = TV_GENRES[category];
    const tvWanted = category !== 'cinema' && category !== 'digital';

    const movieLists = [];
    if (wants('cinema')) movieLists.push(movies('FR', '2|3'));
    if (wants('digital')) movieLists.push(movies('FR', '4'), movies('US', '4'));
    const tvLists = tvWanted ? Array.from({ length: TV_PAGES }, (_, i) => list('discover/tv', tvQuery, (page - 1) * TV_PAGES + i + 1)) : [];
    const [filmPages, tvPages] = await Promise.all([Promise.all(movieLists), Promise.all(tvLists)]);
    more = filmPages.some((p) => !p.last) || (tvPages.length > 0 && !tvPages.at(-1).last);
    const shows = unique(tvPages.flatMap((p) => p.results)).filter((s) => ['all', 'premiere'].includes(category) || TV_GENRES[category] || tvCategory(s) === category);

    const [films, episodes] = await Promise.all([
      mapLimit(unique(filmPages.flatMap((p) => p.results)), (m) => this.filmDates(m, inside, wants)),
      mapLimit(shows, (s) => this.episodeDates(s, to, inside))
    ]);
    const items = [...films, ...episodes.filter((e) => category !== 'premiere' || e.premiere)];
    return { items: items.sort((a, b) => a.date.localeCompare(b.date) || b.popularity - a.popularity), more };
  }
  /** La liste ne dit pas à quel pays ni à quel type correspond la date : on lit le détail du film. */
  async filmDates(m, inside, wants) {
    const { results } = await this.cached(`movie/${m.id}/release_dates`, {}, (r) => ({ results: r.results.filter((x) => ['FR', 'US'].includes(x.iso_3166_1)) }));
    const dates = (country, types) => (results.find((r) => r.iso_3166_1 === country)?.release_dates || [])
      .filter((d) => types.includes(d.type)).map((d) => d.release_date.slice(0, 10)).sort();
    const base = { ...Tmdb.card(m, 'movie'), popularity: m.popularity || 0 }, out = [];
    const theater = wants('cinema') && dates('FR', [2, 3]).find(inside);
    if (theater) out.push({ ...base, date: theater, type: 'cinema', label: 'Cinéma' });
    const fr = dates('FR', [4]);
    // Sans date française connue, la date américaine donne la meilleure indication.
    const digital = wants('digital') && (fr.length ? fr : dates('US', [4])).find(inside);
    if (digital) out.push({ ...base, date: digital, type: 'digital', label: fr.length ? 'Numérique' : 'Numérique (États-Unis)' });
    return out;
  }
  async episodeDates(s, to, inside) {
    const show = await this.cached(`tv/${s.id}`, {}, (x) => ({
      seasons: (x.seasons || []).map((n) => ({ season_number: n.season_number, air_date: n.air_date })),
      near: [x.last_episode_to_air, x.next_episode_to_air].filter(Boolean).map((e) => ({ season_number: e.season_number, air_date: e.air_date }))
    }));
    // La dernière saison commencée à cette date, plus celle des épisodes proches s'ils tombent dans la période.
    const started = show.seasons.filter((n) => n.season_number > 0 && n.air_date && n.air_date <= to).sort((a, b) => b.air_date.localeCompare(a.air_date))[0];
    const numbers = new Set(show.near.filter((e) => e.air_date && inside(e.air_date)).map((e) => e.season_number));
    if (started) numbers.add(started.season_number);
    const days = new Map();
    for (const n of numbers) {
      const eps = await this.cached(`tv/${s.id}/season/${n}`, {}, (x) => (x.episodes || []).map((e) => ({ s: e.season_number, n: e.episode_number, date: e.air_date })));
      for (const e of eps) if (e.date && inside(e.date)) days.set(e.date, [...(days.get(e.date) || []), e]);
    }
    const pad = (n) => String(n).padStart(2, '0'), category = tvCategory(s);
    return [...days].map(([date, eps]) => {
      const a = eps[0], z = eps.at(-1);
      const range = eps.length > 1 ? ` à ${z.s === a.s ? '' : `S${pad(z.s)}`}E${pad(z.n)}` : '';
      return {
        ...Tmdb.card(s, 'tv'), popularity: s.popularity || 0, date, type: category, category: TV_LABELS[category], season: a.s,
        premiere: a.n === 1 && a.s > 0 ? (a.s === 1 ? 'Nouvelle série' : 'Nouvelle saison') : '',
        label: `S${pad(a.s)}E${pad(a.n)}${range}`
      };
    });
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

module.exports = { Tmdb, CATEGORIES };
