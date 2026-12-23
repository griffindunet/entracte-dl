'use strict';
const { requestJson } = require('./http');

const IMG = 'https://image.tmdb.org/t/p/';

class Tmdb {
  constructor(key) { this.key = key; }
  get(path, query = {}) {
    const url = new URL('https://api.themoviedb.org/3/' + path);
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
