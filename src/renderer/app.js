'use strict';
/* ---------- Outils ---------- */
const $ = (id) => document.getElementById(id);
function el(tag, props = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props || {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...children.flat(3).filter((c) => c !== null && c !== undefined && c !== false));
  return n;
}
async function call(name, arg) {
  const r = await window.api.call(name, arg);
  if (r.ok) return r.data;
  const e = new Error(r.error); e.code = r.code; throw e;
}
function toast(message, error = false) {
  const t = el('div', { class: `toast${error ? ' error' : ''}` }, message);
  $('toasts').append(t);
  // Réaffiché pour passer au-dessus d'une fenêtre modale déjà ouverte.
  if ($('toasts').matches(':popover-open')) $('toasts').hidePopover();
  $('toasts').showPopover();
  setTimeout(() => t.remove(), error ? 8000 : 4000);
}
/** Désactive le bouton pendant l'action et affiche le résultat ou l'erreur. */
async function act(button, fn) {
  button.disabled = true;
  try { const r = await fn(); if (r?.message) toast(r.message); return r ?? true; }
  catch (e) { toast(e.message, true); return null; }
  finally { button.disabled = false; }
}
function size(b) {
  if (!b) return '0 Go';
  const u = ['o', 'Ko', 'Mo', 'Go', 'To']; let i = 0;
  while (b >= 1000 && i < 4) { b /= 1000; i++; }
  return `${b.toLocaleString('fr-FR', { maximumFractionDigits: b < 10 ? 1 : 0 })} ${u[i]}`;
}
const when = (d) => new Date(d).toLocaleString('fr-FR', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const kindName = (k) => (k === 'movie' ? 'Film' : 'Série');
const plural = (n, one, many) => `${n} ${n > 1 ? many : one}`;
const errorsBox = (errors) => (errors || []).map((e) => el('p', { class: 'notice bad select' }, e));
const empty = (title, text, action) => el('div', { class: 'empty' }, el('h2', {}, title), el('p', {}, text), action);
const field = (label, input, cls) => el('label', { class: `field ${cls || ''}` }, el('span', {}, label), input);
const check = (label, checked, props = {}) => { const input = el('input', { type: 'checkbox', checked, ...props }); return Object.assign(el('label', { class: 'check' }, input, label), { input }); };

/* ---------- Navigation ---------- */
let app = {};
let page = 'discover';
let token = 0;      // invalide les réponses arrivées après un changement de page
let poll = null;
let jobs = [];
const PAGES = {
  discover: ['Découvrir', viewDiscover], calendar: ['Calendrier', viewCalendar], library: ['Bibliothèque', viewLibrary],
  queue: ['Téléchargements', viewQueue], schedule: ['Programmation', viewSchedule], admin: ['Administration', viewAdmin]
};
function drawNav() {
  const waiting = jobs.filter((j) => j.status === 'pending').length;
  const button = ([id, [label]]) => el('button', { 'aria-current': page === id ? 'page' : null, onclick: () => go(id) }, label,
    id === 'schedule' && waiting ? el('span', { class: 'count', title: 'En attente' }, String(waiting)) : null);
  const entries = Object.entries(PAGES);
  $('nav').replaceChildren(...entries.slice(0, -1).map(button), el('span', { class: 'last' }), updateCard() || '', button(entries.at(-1)),
    el('button', { class: 'version', title: 'Voir les nouveautés', onclick: () => openNews() }, `Version ${app.version || ''}`));
}
/** Mise à jour visible depuis toutes les pages : un clic suffit pour l'installer. */
function updateCard() {
  const u = app.update;
  const action = (label, name) => el('button', { class: 'primary', onclick: (e) => act(e.target, async () => { await call(name); }) }, label);
  if (u?.status === 'ready') return el('div', { class: 'update' }, el('strong', {}, `Version ${u.version} prête`), action('Installer et redémarrer', 'update:install'));
  if (u?.status === 'available') return el('div', { class: 'update' }, el('strong', {}, `Version ${u.version} disponible`), action('Télécharger', 'update:download'));
  if (u?.status === 'downloading') return el('div', { class: 'update' }, el('span', { class: 'small' }, `Mise à jour : ${u.percent} %`), el('progress', { max: 100, value: u.percent, 'aria-label': 'Téléchargement de la mise à jour' }));
  return null;
}
async function openNews(onlyLatest = false) {
  const log = await call('news'), list = onlyLatest ? log.filter((v) => v.version === app.version) : log;
  if (!list.length) return;
  openModal(el('div', { class: 'body' }, el('div', {}), el('h2', {}, onlyLatest ? `Nouveautés de la version ${app.version}` : 'Nouveautés'), list.map((v) => el('section', { class: 'stack tight' },
    onlyLatest ? null : el('h3', {}, `Version ${v.version}`, el('span', { class: 'muted small' }, ` · ${new Date(`${v.date}T12:00`).toLocaleDateString('fr-FR', { day: 'numeric', month: 'long', year: 'numeric' })}`)),
    el('ul', { class: 'news' }, v.notes.map((n) => el('li', {}, n)))))));
}
async function go(id, arg) {
  page = id; clearInterval(poll); drawNav();
  const mine = ++token;
  const alive = () => mine === token;
  const show = (...nodes) => { if (alive()) $('view').replaceChildren(el('div', { class: 'stack' }, nodes)); };
  $('view').scrollTop = 0;
  show(el('p', { class: 'muted' }, 'Chargement…'));
  try { await (PAGES[id]?.[1] || viewSearch)(show, alive, arg); }
  catch (e) {
    show(e.code === 'NOT_CONFIGURED'
      ? empty('Reliez votre serveur', 'Entrez l\'adresse et la clé API de Radarr et de Sonarr pour commencer.', el('button', { class: 'primary', onclick: () => go('admin', 'servers') }, 'Configurer les serveurs'))
      : empty('Impossible d\'afficher cette page', e.message, el('button', { onclick: () => go(id, arg) }, 'Réessayer')));
  }
}

/* ---------- Affiches ---------- */
function poster(item, bar) {
  const p = el('div', { class: 'poster' }, item.title);
  if (item.poster) p.append(el('img', { src: item.poster, alt: '', loading: 'lazy', onerror: (e) => e.target.remove() }));
  if (bar && item.libraryId) {
    const fill = el('i'); fill.style.width = `${item.total ? Math.min(100, item.have / item.total * 100) : 0}%`;
    p.append(el('div', { class: 'state' }, fill));
  }
  return p;
}
function stateText(i) {
  if (!i.libraryId) return '';
  if (i.kind === 'movie') return i.have ? 'Disponible' : 'En attente';
  return `${i.have}/${i.total} ép.`;
}
const card = (i) => el('button', { class: `card ${i.kind}`, onclick: () => openDetails(i) },
  poster(i, true),
  el('span', { class: 'name', title: i.title }, i.title),
  el('span', { class: 'small muted' }, el('span', { class: 'kind' }, i.category || kindName(i.kind)), (i.label ? [i.label] : [i.year, stateText(i)]).filter(Boolean).map((x) => ` · ${x}`)),
  i.premiere ? el('span', { class: 'small premiere' }, i.premiere) : null);

/* ---------- Pages ---------- */
async function viewDiscover(show) {
  const { sections, errors, source } = await call('discover');
  show(el('h1', {}, 'Découvrir'), errorsBox(errors),
    source === 'library' ? el('p', { class: 'muted' }, 'Ajoutez une clé TMDB dans Administration pour voir les tendances ici.') : null,
    sections.length
      ? sections.map((s) => el('section', { class: 'stack tight' }, el('h2', {}, s.title), el('div', { class: 'strip' }, s.items.map(card))))
      : errors.length ? null : empty('Bibliothèque vide', 'Utilisez la recherche en haut de la fenêtre pour ajouter un premier titre.'));
}

const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
const CATS = [['all', 'Tout'], ['cinema', 'Cinéma'], ['digital', 'Numérique'], ['series', 'Séries'], ['premiere', 'Nouvelles saisons'], ['reality', 'Téléréalité'],
  ['talk', 'Talk-shows'], ['news', 'Actualités'], ['soap', 'Feuilletons'], ['documentary', 'Documentaires']];
const VIEWS = [['day', 'Jour'], ['week', 'Semaine'], ['month', 'Mois'], ['list', 'Liste']];
const mondayOf = (d) => addDays(d, -((d.getDay() + 6) % 7));
const saved = localStorage.getItem('calendarView');
const cal = { view: VIEWS.some(([v]) => v === saved) ? saved : 'week', category: 'all', anchor: new Date() };

function calendarRange() {
  const a = cal.anchor;
  if (cal.view === 'day') return [addDays(a, 0), 1];
  if (cal.view !== 'month') return [mondayOf(a), 7];
  const start = mondayOf(new Date(a.getFullYear(), a.getMonth(), 1)), end = new Date(a.getFullYear(), a.getMonth() + 1, 0);
  return [start, Math.ceil((Math.round((end - start) / 86400000) + 1) / 7) * 7];
}
async function viewCalendar(show, alive) {
  const [start, count] = calendarRange(), days = Array.from({ length: count }, (_, n) => addDays(start, n)), end = days.at(-1);
  const text = (d, o) => d.toLocaleDateString('fr-FR', o), today = dayKey(new Date());
  const step = (n) => {
    const a = cal.anchor;
    cal.anchor = cal.view === 'month' ? new Date(a.getFullYear(), a.getMonth() + n, 1) : addDays(a, cal.view === 'day' ? n : 7 * n);
    go('calendar');
  };
  const openDay = (d) => { cal.view = 'day'; cal.anchor = d; go('calendar'); };
  const period = cal.view === 'day' ? text(start, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
    : cal.view === 'month' ? text(cal.anchor, { month: 'long', year: 'numeric' })
      : `Du ${text(start, { day: 'numeric', month: 'long' })} au ${text(end, { day: 'numeric', month: 'long', year: 'numeric' })}`;
  const head = el('div', { class: 'cal-head' },
    el('div', { class: 'row between' }, el('div', {}, el('h1', {}, 'Calendrier des sorties'), el('p', { class: 'muted' }, period)),
      el('div', { class: 'row' }, el('button', { onclick: () => step(-1) }, 'Précédent'), el('button', { onclick: () => { cal.anchor = new Date(); go('calendar'); } }, "Aujourd'hui"), el('button', { onclick: () => step(1) }, 'Suivant'))),
    el('div', { class: 'row between' }, tabs(VIEWS, cal.view, (v) => { cal.view = v; localStorage.setItem('calendarView', v); go('calendar'); }),
      el('select', { 'aria-label': 'Catégorie', onchange: (e) => { cal.category = e.target.value; go('calendar'); } }, CATS.map(([v, l]) => el('option', { value: v, selected: v === cal.category }, l)))));
  const items = [], seen = new Set(), body = el('div'), foot = el('div', { class: 'row' });
  let page = 0, more = false;
  const load = async () => {
    const r = await call('calendar', { from: dayKey(start), to: dayKey(end), category: cal.category, page: ++page });
    for (const i of r.items) { const k = [i.date, i.kind, i.tmdbId, i.type].join(); if (!seen.has(k)) { seen.add(k); items.push(i); } }
    items.sort((a, b) => b.popularity - a.popularity);
    more = r.more;
  };
  const on = (d) => items.filter((i) => i.date === dayKey(d));
  const none = () => el('p', { class: 'small muted' }, 'Aucune sortie');
  const draw = () => {
    if (cal.view === 'day') body.replaceChildren(on(start).length ? el('div', { class: 'grid' }, on(start).map(card)) : empty('Aucune sortie ce jour-là', 'Essayez une autre date ou une autre catégorie.'));
    else if (cal.view === 'list') {
      body.replaceChildren(el('div', { class: 'stack' }, days.map((d) => el('section', { class: 'stack tight' },
        el('h2', { class: dayKey(d) === today ? 'today' : '' }, text(d, { weekday: 'long', day: 'numeric', month: 'long' }), dayKey(d) === today ? ' (aujourd\'hui)' : ''),
        on(d).length ? el('div', { class: 'grid' }, on(d).map(card)) : none()))));
    } else if (cal.view === 'week') {
      body.replaceChildren(el('div', { class: 'week' }, days.map((d) => el('section', {},
        el('button', { class: `daybtn${dayKey(d) === today ? ' today' : ''}`, onclick: () => openDay(d) }, text(d, { weekday: 'short', day: 'numeric' })), on(d).length ? on(d).map(card) : none()))));
    } else {
      body.replaceChildren(el('div', { class: 'month' }, days.slice(0, 7).map((d) => el('span', { class: 'small muted' }, text(d, { weekday: 'short' }))), days.map((d) => {
        const list = on(d);
        return el('section', { class: d.getMonth() === cal.anchor.getMonth() ? '' : 'other' },
          el('button', { class: `daybtn${dayKey(d) === today ? ' today' : ''}`, 'aria-label': text(d, { day: 'numeric', month: 'long' }), onclick: () => openDay(d) }, String(d.getDate())),
          list.slice(0, 4).map((i) => el('button', { class: `entry ${i.kind}`, title: `${i.title} · ${i.label}`, onclick: () => openDetails(i) }, i.title)),
          list.length > 4 ? el('button', { class: 'entry muted', onclick: () => openDay(d) }, `+ ${list.length - 4} autres`) : null);
      })));
    }
    foot.replaceChildren(el('span', { class: 'muted' }, plural(items.length, 'sortie affichée', 'sorties affichées')),
      more ? el('button', { onclick: async (e) => { if (await act(e.target, async () => { e.target.textContent = 'Chargement…'; await load(); }) !== null) draw(); else { page--; e.target.textContent = 'Afficher plus de sorties'; } } }, 'Afficher plus de sorties') : el('span', { class: 'muted' }, 'Tout est affiché.'));
  };
  show(head, el('p', { class: 'muted' }, 'Récupération des sorties…'));
  try { await load(); } catch (e) {
    if (e.code !== 'NO_TMDB') return show(head, empty('Calendrier indisponible', e.message, el('button', { onclick: () => go('calendar') }, 'Réessayer')));
    return show(empty('Ajoutez une clé TMDB', 'Les dates de sortie viennent de TMDB. La clé est gratuite et se règle une seule fois.', el('button', { class: 'primary', onclick: () => go('admin', 'servers') }, 'Ajouter la clé')));
  }
  draw();
  show(head, body, foot, el('p', { class: 'small muted' }, 'D\'après TMDB, des plus populaires aux moins connues. Cinéma : dates françaises. Émissions : date de première diffusion, souvent dans le pays d\'origine.'));
  if (alive() && cal.view === 'list') body.querySelector('h2.today')?.scrollIntoView({ block: 'start' });
}

async function viewSearch(show, alive, term) {
  const { items, errors } = await call('search', term);
  let kind = 'all';
  const grid = el('div', { class: 'grid' });
  const draw = () => grid.replaceChildren(...items.filter((i) => kind === 'all' || i.kind === kind).map(card));
  draw();
  show(el('div', { class: 'row between' }, el('h1', {}, `Résultats pour « ${term} »`), tabs([['all', 'Tout'], ['movie', 'Films'], ['series', 'Séries']], 'all', (k) => { kind = k; draw(); })),
    errorsBox(errors), items.length ? grid : errors.length ? null : empty('Aucun résultat', 'Vérifiez l\'orthographe ou essayez le titre original.'));
}
function tabs(entries, current, onPick) {
  const box = el('div', { class: 'tabs' });
  const draw = (cur) => box.replaceChildren(...entries.map(([id, label]) => el('button', { type: 'button', 'aria-pressed': String(id === cur), onclick: () => { draw(id); onPick(id); } }, label)));
  draw(current);
  return box;
}

async function viewLibrary(show) {
  const { items, errors } = await call('library');
  let kind = 'all', text = '';
  const grid = el('div', { class: 'grid' }), total = el('span', { class: 'muted' });
  const draw = () => {
    const list = items.filter((i) => (kind === 'all' || (kind === 'missing' ? i.monitored && i.have < i.total : i.kind === kind)) && i.title.toLowerCase().includes(text));
    grid.replaceChildren(...list.map(card));
    total.textContent = `${plural(list.length, 'titre', 'titres')}, ${size(list.reduce((s, i) => s + i.size, 0))}`;
  };
  draw();
  show(el('div', { class: 'row between' }, el('div', {}, el('h1', {}, 'Bibliothèque'), total),
    el('div', { class: 'row' }, tabs([['all', 'Tout'], ['movie', 'Films'], ['series', 'Séries'], ['missing', 'Incomplets']], 'all', (k) => { kind = k; draw(); }),
      el('input', { type: 'search', placeholder: 'Filtrer', 'aria-label': 'Filtrer la bibliothèque', oninput: (e) => { text = e.target.value.toLowerCase(); draw(); } }))),
  errorsBox(errors), items.length ? grid : errors.length ? null : empty('Bibliothèque vide', 'Les titres ajoutés apparaîtront ici.'));
}

const QSTATE = {
  downloading: 'En cours', paused: 'En pause', queued: 'En file', completed: 'Terminé, import en cours', delay: 'Différé',
  downloadClientUnavailable: 'Client de téléchargement indisponible', warning: 'Problème', failed: 'Échec'
};
const HEVENT = {
  grabbed: 'Envoyé au téléchargement', downloadFolderImported: 'Importé', downloadFailed: 'Échec du téléchargement', downloadIgnored: 'Ignoré',
  movieFileDeleted: 'Fichier supprimé', episodeFileDeleted: 'Fichier supprimé', movieFileRenamed: 'Fichier renommé', episodeFileRenamed: 'Fichier renommé',
  movieFolderImported: 'Importé du dossier', seriesFolderImported: 'Importé du dossier'
};
async function viewQueue(show, alive) {
  const live = el('div', { class: 'stack' }), past = el('div', { class: 'list' });
  const drawQueue = async () => {
    const { items, errors } = await call('queue');
    if (!alive()) return;
    live.replaceChildren(...errorsBox(errors), items.length ? el('div', { class: 'list' }, items.map(queueRow)) : errors.length ? '' : empty('Aucun téléchargement en cours', 'Les recherches réussies apparaissent ici dès que le client les reçoit.'));
  };
  const queueRow = (q) => {
    const pct = q.size ? Math.round((q.size - q.left) / q.size * 100) : 0;
    const label = q.state === 'importPending' || q.state === 'importBlocked' ? 'Import bloqué' : q.state === 'importing' ? 'Import en cours' : QSTATE[q.status] || q.status;
    const eps = q.episodes.length > 3 ? plural(q.episodes.length, 'épisode', 'épisodes') : q.episodes.join(', ');
    return el('div', { class: `item ${q.kind}` }, el('div', { class: 'grow' },
      el('div', { class: 'row between' }, el('h3', {}, q.title, eps ? ` · ${eps}` : ''), el('span', { class: q.health === 'ok' || !q.health ? 'muted' : 'bad' }, `${label} · ${pct} %`)),
      el('progress', { max: 100, value: pct, 'aria-label': `Progression de ${q.title}` }),
      el('p', { class: 'small muted' }, [q.quality, `${size(q.size - q.left)} sur ${size(q.size)}`, q.timeleft && q.left ? `reste ${q.timeleft.replace(/\.\d+$/, '')}` : '', q.client].filter(Boolean).join(' · ')),
      q.error ? el('p', { class: 'small bad select' }, q.error) : null),
    el('button', { class: 'danger', onclick: () => confirmBox({
      title: `Annuler « ${q.title} » ?`, text: 'Le téléchargement et ses données partielles seront supprimés du client.', option: 'Ne plus jamais prendre cette version', action: 'Annuler le téléchargement',
      run: async (blocklist) => { const r = await call('queue:remove', { kind: q.kind, ids: q.ids, blocklist }); drawQueue().catch(() => {}); return r; }
    }) }, 'Annuler'));
  };
  const drawPast = async () => {
    const { items } = await call('history');
    past.replaceChildren(...items.slice(0, 40).map((h) => el('div', { class: `item ${h.kind}` }, el('div', { class: 'grow' }, el('h3', {}, h.title, h.episode ? ` · ${h.episode}` : ''),
      el('p', { class: 'small muted' }, [HEVENT[h.event] || h.event, h.quality].filter(Boolean).join(' · '))), el('span', { class: 'small muted' }, when(h.date)))));
    if (!items.length) past.append(el('p', { class: 'muted' }, 'Aucune activité pour le moment.'));
  };
  await Promise.all([drawQueue(), drawPast()]);
  show(el('h1', {}, 'Téléchargements'), live, el('h2', {}, 'Activité récente'), past);
  if (alive()) poll = setInterval(() => drawQueue().catch(() => {}), 5000);
}

const JSTATE = { pending: 'En attente', running: 'Envoi en cours', done: 'Lancé', failed: 'Échec' };
async function viewSchedule(show) {
  jobs = await call('jobs'); drawNav();
  const row = (j) => el('div', { class: `item ${j.request.kind}` }, poster(j), el('div', { class: 'grow' },
    el('h3', {}, j.title), el('p', { class: 'small muted' }, el('span', { class: 'kind' }, kindName(j.request.kind)), ` · ${when(j.runAt)}`,
      j.request.kind === 'series' ? ` · ${j.request.seasons.map((n) => (n ? `saison ${n}` : 'spéciaux')).join(', ')}` : ''),
    j.message ? el('p', { class: `small select ${j.status === 'done' ? 'muted' : 'bad'}` }, j.message, j.status === 'pending' ? ` Nouvel essai ${when(j.nextAt)}.` : '') : null),
  el('span', { class: j.status === 'failed' ? 'bad' : j.status === 'done' ? 'good' : 'muted' }, JSTATE[j.status]),
  j.status === 'pending' || j.status === 'failed' ? el('button', { onclick: (e) => act(e.target, () => call('jobs:run', j.id)) }, j.status === 'failed' ? 'Réessayer' : 'Lancer maintenant') : null,
  j.status !== 'running' ? el('button', { class: 'danger', onclick: (e) => act(e.target, () => call('jobs:remove', j.id)) }, 'Retirer') : null);
  const todo = jobs.filter((j) => j.status === 'pending' || j.status === 'running'), past = jobs.filter((j) => !todo.includes(j)).reverse();
  show(el('div', {}, el('h1', {}, 'Programmation'), el('p', { class: 'muted' }, 'L\'app doit être ouverte, même réduite près de l\'horloge. Sinon, le lancement se fait à la prochaine ouverture.')),
    todo.length ? el('div', { class: 'list' }, todo.map(row)) : empty('Rien de programmé', 'Ouvrez un film ou une série, puis choisissez « Programmer ».'),
    past.length ? [el('h2', {}, 'Terminés'), el('div', { class: 'list' }, past.map(row))] : null);
}

/* ---------- Fenêtres ---------- */
function openModal(...nodes) {
  const m = $('modal');
  m.classList.remove('tutorial');
  m.replaceChildren(el('button', { class: 'close', onclick: () => m.close() }, 'Fermer'), ...nodes);
  if (!m.open) m.showModal();
  m.scrollTop = 0;
}
$('modal').addEventListener('click', (e) => { if (e.target === $('modal') && !$('modal').classList.contains('tutorial')) $('modal').close(); });
let modalToken = 0;
$('modal').addEventListener('close', () => { modalToken++; });

function confirmBox({ title, text, option, action, run }) {
  const opt = option ? check(option, false) : null;
  openModal(el('div', { class: 'body', style: undefined }, el('div', {}), el('h2', {}, title), el('p', { class: 'muted' }, text), opt,
    el('div', { class: 'row' }, el('button', { class: 'danger', onclick: async (e) => { if (await act(e.target, () => run(!!opt?.input.checked))) $('modal').close(); } }, action),
      el('button', { onclick: () => $('modal').close() }, 'Garder'))));
}

/** Sortie à venir : le soir même à 20 h. Sinon, la nuit prochaine à 2 h. */
function suggestedDate(release) {
  const d = release ? new Date(`${release}T20:00`) : null;
  return d && d > new Date() ? local(d) : tonight();
}
function tonight() {
  const d = new Date(); d.setHours(2, 0, 0, 0); if (d < new Date()) d.setDate(d.getDate() + 1);
  return local(d);
}
function local(d) { return new Date(d - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16); }

async function openDetails(ref) {
  const mine = ++modalToken;
  openModal(el('div', { class: 'body' }, el('div', {}), el('h2', {}, ref.title), el('p', { class: 'muted' }, 'Chargement…')));
  let data;
  try { data = await call('details', { kind: ref.kind, tmdbId: ref.tmdbId, tvdbId: ref.tvdbId }); }
  catch (e) { if (mine === modalToken) openModal(el('div', { class: 'body' }, el('div', {}), el('h2', {}, ref.title), el('p', { class: 'bad select' }, e.message))); return; }
  if (mine !== modalToken) return;
  const { item, options } = data;
  const isNew = !item.libraryId;

  const profile = el('select', {}, options.profiles.map((p) => el('option', { value: p.id, selected: p.id === options.defaultProfile }, p.name)));
  const folder = el('select', {}, options.folders.map((f) => el('option', { value: f.path, selected: f.path === options.defaultFolder }, `${f.path} (${size(f.free)} libres)`)));
  const seasons = item.seasons.map((s) => check(`${s.number ? `Saison ${s.number}` : 'Spéciaux'}${isNew ? '' : ` · ${s.have}/${s.total}`}`, ref.season !== undefined ? s.number === ref.season : isNew ? s.number > 0 : s.monitored && s.number > 0 && s.have < s.total, { value: s.number }));
  const all = el('button', { type: 'button', onclick: () => { const on = seasons.some((c) => !c.input.checked && c.input.value !== '0'); for (const c of seasons) if (c.input.value !== '0') c.input.checked = on; } }, 'Tout cocher ou décocher');
  const date = el('input', { type: 'datetime-local', value: suggestedDate(ref.date), min: local(new Date()), 'aria-label': 'Date et heure du lancement' });

  const request = (search = true) => {
    const picked = seasons.filter((c) => c.input.checked).map((c) => Number(c.input.value));
    if (item.kind === 'series' && !picked.length) throw new Error('Choisissez au moins une saison.');
    return { kind: item.kind, tmdbId: item.tmdbId, tvdbId: item.tvdbId, qualityProfileId: Number(profile.value), rootFolderPath: folder.value, seasons: picked, search };
  };
  const refresh = () => { if (page === 'library') go('library'); };
  const now = async (e) => { if (await act(e.target, () => call('download', request()))) { $('modal').close(); refresh(); } };
  const later = async (e) => {
    const ok = await act(e.target, async () => {
      if (!date.value) throw new Error('Choisissez une date et une heure.');
      const runAt = new Date(date.value).getTime();
      await call('jobs:add', { request: request(), title: item.title, poster: item.poster, runAt });
      return { message: `Programmé pour ${when(runAt)}.` };
    });
    if (ok) $('modal').close();
  };
  const manual = async (e) => {
    const r = await act(e.target, async () => {
      if (item.kind === 'series' && request().seasons.length !== 1) throw new Error('Cochez une seule saison pour choisir la version.');
      return isNew ? call('download', request(false)) : { libraryId: item.libraryId };
    });
    if (r) { refresh(); openReleases(item, r.libraryId, item.kind === 'series' ? request().seasons[0] : null); }
  };

  openModal(el('div', { class: `hero ${item.kind}` }, poster(item), el('div', { class: 'stack' },
    el('div', {}, el('h1', {}, item.title), el('p', { class: 'muted' }, el('span', { class: 'kind' }, kindName(item.kind)),
      [item.year, item.runtime ? `${item.runtime} min` : '', item.rating ? `${item.rating.toFixed(1)}/10` : '', item.genres.slice(0, 3).join(', '), stateText(item)].filter(Boolean).map((x) => ` · ${x}`))),
    el('p', { class: 'overview select' }, item.overview || 'Pas de résumé disponible.'))),
  el('div', { class: 'body' },
    item.kind === 'series' ? el('div', { class: 'stack tight' }, el('div', { class: 'row between' }, el('h2', {}, 'Saisons'), all), el('div', { class: 'seasons' }, seasons)) : null,
    isNew ? el('div', { class: 'form' }, field('Qualité', profile), field('Dossier sur le serveur', folder)) : null,
    el('div', { class: 'row' }, el('button', { class: 'primary', onclick: now }, isNew ? 'Télécharger maintenant' : 'Rechercher maintenant'),
      el('button', { onclick: manual }, 'Choisir la version')),
    el('div', { class: 'row' }, date, el('button', { onclick: later }, 'Programmer')),
    isNew ? null : el('div', {}, el('button', { class: 'danger', onclick: () => confirmBox({
      title: `Retirer « ${item.title} » de la bibliothèque ?`, text: `${size(item.size)} de fichiers sur le serveur. Ils sont conservés sauf si vous cochez la case.`,
      option: 'Supprimer aussi les fichiers du serveur, définitivement', action: 'Retirer',
      run: async (deleteFiles) => { const r = await call('library:remove', { kind: item.kind, libraryId: item.libraryId, deleteFiles }); refresh(); return r; }
    }) }, 'Retirer de la bibliothèque'))));
}

async function openReleases(item, libraryId, season) {
  const mine = ++modalToken;
  const title = `${item.title}${season !== null ? ` · ${season ? `saison ${season}` : 'spéciaux'}` : ''}`;
  openModal(el('div', { class: 'body' }, el('div', {}), el('h2', {}, title), el('p', { class: 'muted' }, 'Interrogation des indexeurs, cela peut prendre une minute…')));
  let list, error;
  try { list = await call('releases', { kind: item.kind, libraryId, season }); } catch (e) { error = e; }
  if (mine !== modalToken) return;
  const row = (r) => el('tr', {}, el('td', {}, el('div', { class: 'select' }, r.title), el('div', { class: 'small muted' }, [r.indexer, r.languages.join(', ')].filter(Boolean).join(' · ')),
    r.rejected ? el('div', { class: 'small bad' }, r.rejections.join(' ')) : null),
  el('td', { class: 'num' }, r.quality), el('td', { class: 'num' }, size(r.size)), el('td', { class: 'num' }, r.seeders === null ? 'Usenet' : String(r.seeders)),
  el('td', { class: 'num' }, r.ageHours < 48 ? `${Math.round(r.ageHours)} h` : `${Math.round(r.ageHours / 24)} j`),
  el('td', {}, el('button', { onclick: async (e) => { const b = e.target; if (await act(b, () => call('grab', { kind: item.kind, guid: r.guid, indexerId: r.indexerId }))) { b.textContent = 'Envoyé'; b.disabled = true; } } }, 'Prendre')));
  openModal(el('div', { class: 'body' }, el('div', {}), el('h2', {}, title),
    error ? el('p', { class: 'bad select' }, error.message)
      : list.length ? el('table', {}, el('thead', {}, el('tr', {}, ['Version', 'Qualité', 'Taille', 'Sources', 'Âge', ''].map((h) => el('th', {}, h)))), el('tbody', {}, list.map(row)))
        : el('p', { class: 'muted' }, 'Aucune version trouvée par vos indexeurs.')));
}

/* ---------- Administration ---------- */
async function viewAdmin(show, alive, tab = 'servers') {
  app = await call('state');
  if (!app.unlocked) {
    const pin = el('input', { type: 'password', inputMode: 'numeric', autocomplete: 'off', maxLength: 12 });
    show(el('h1', {}, 'Administration'), el('form', { class: 'section', onsubmit: async (e) => { e.preventDefault(); if (await act(e.submitter, () => call('unlock', pin.value))) go('admin', tab); else { pin.value = ''; pin.focus(); } } },
      field('Code d\'administration', pin), el('div', {}, el('button', { class: 'primary' }, 'Déverrouiller'))));
    pin.focus();
    return;
  }
  const conf = await call('admin:config');
  const body = el('div', { class: 'stack' });
  const TABS = { servers: ['Serveurs', adminServers], state: ['État du serveur', adminState], update: ['Mises à jour', adminUpdate], general: ['Général', adminGeneral] };
  const draw = async (id) => {
    if (!alive()) return;
    adminTab = id;
    body.replaceChildren(el('p', { class: 'muted' }, 'Chargement…'));
    const nodes = await TABS[id][1](id === 'servers' ? conf : await call('admin:config'));
    if (alive() && adminTab === id) body.replaceChildren(...nodes);
  };
  show(el('div', { class: 'row between' }, el('h1', {}, 'Administration'), app.pin ? el('button', { onclick: async () => { await call('lock'); go('discover'); } }, 'Verrouiller') : null),
    tabs(Object.entries(TABS).map(([k, [l]]) => [k, l]), tab, draw), body);
  await draw(tab);
}
let adminTab = '';

async function adminServers() {
  const conf = await call('admin:config');
  return [serverForm('radarr', 'movie', 'Radarr (films)', 'https://radarr.mondomaine.fr ou http://ip:7878', conf.radarr),
    serverForm('sonarr', 'series', 'Sonarr (séries)', 'https://sonarr.mondomaine.fr ou http://ip:8989', conf.sonarr), tmdbForm(conf.tmdb)];
}
function secret(has) { return el('input', { type: 'password', autocomplete: 'off', placeholder: has ? 'Enregistré, laisser vide pour conserver' : '' }); }
const reloadServers = async () => { app = await call('state'); go('admin', 'servers'); };
function serverForm(section, kind, title, hint, c, saved = reloadServers) {
  const url = el('input', { value: c.url, placeholder: hint, spellcheck: false }), key = secret(c.has_apiKey);
  const user = el('input', { value: c.user, autocomplete: 'off' }), password = secret(c.has_password);
  const patch = () => ({ url: url.value, apiKey: key.value, user: user.value, password: user.value ? password.value : null });
  const warn = el('p', { class: 'small bad' });
  const checkUrl = () => { warn.textContent = /^http:\/\/(?!localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/i.test(url.value.trim()) ? 'En http://, la clé API circule en clair sur Internet. Préférez https:// ou un VPN.' : ''; };
  url.addEventListener('input', checkUrl); checkUrl();
  const defaults = el('div', { class: 'form' });
  const loadDefaults = async () => {
    if (!c.url || !c.has_apiKey) return;
    try {
      const o = await call('admin:options', kind);
      const p = el('select', {}, o.profiles.map((x) => el('option', { value: x.id, selected: x.id === o.defaultProfile }, x.name)));
      const f = el('select', {}, o.folders.map((x) => el('option', { value: x.path, selected: x.path === o.defaultFolder }, x.path)));
      const save = () => act(p, async () => { await call('admin:save', { section, patch: { profileId: Number(p.value), rootFolder: f.value } }); return { message: 'Choix par défaut enregistrés.' }; });
      p.addEventListener('change', save); f.addEventListener('change', save);
      defaults.replaceChildren(field('Qualité par défaut', p), field('Dossier par défaut', f));
    } catch (e) { defaults.replaceChildren(el('p', { class: 'small bad wide select' }, e.message)); }
  };
  loadDefaults();
  return el('form', { class: 'section', onsubmit: async (e) => {
    e.preventDefault();
    const ok = await act(e.submitter, async () => {
      const r = await call('admin:test', { section, patch: patch() });
      await call('admin:save', { section, patch: patch() });
      return { message: `${r.message} Réglages enregistrés.` };
    });
    if (ok) saved();
  } }, el('h2', {}, title),
  el('div', { class: 'form' }, field('Adresse', url, 'wide'), field('Clé API (Settings > General)', key, 'wide'),
    field('Identifiant du proxy, si besoin', user), field('Mot de passe du proxy', password)),
  warn, el('div', { class: 'row' }, el('button', { class: 'primary' }, 'Tester et enregistrer'),
    c.url ? el('button', { type: 'button', class: 'danger', onclick: async (e) => { if (await act(e.target, () => call('admin:save', { section, patch: { url: '', apiKey: null, user: '', password: null } }))) saved(); } }, 'Déconnecter') : null), defaults);
}
function tmdbForm(c, reload = reloadServers) {
  const key = secret(c.has_apiKey);
  return el('form', { class: 'section', onsubmit: async (e) => {
    e.preventDefault();
    if (await act(e.submitter, async () => { const r = await call('admin:test', { section: 'tmdb', patch: { apiKey: key.value } }); await call('admin:save', { section: 'tmdb', patch: { apiKey: key.value } }); return r; })) reload();
  } }, el('h2', {}, 'TMDB (facultatif)'),
  el('p', { class: 'muted' }, 'Radarr et Sonarr fournissent déjà les affiches. Une clé TMDB gratuite ajoute le calendrier des sorties, les tendances et les résumés en français.'),
  field('Clé API ou jeton d\'accès', key),
  el('div', { class: 'row' }, el('button', { class: 'primary' }, 'Tester et enregistrer'),
    c.has_apiKey ? el('button', { type: 'button', class: 'danger', onclick: async (e) => { if (await act(e.target, () => call('admin:save', { section: 'tmdb', patch: { apiKey: null } }))) reload(); } }, 'Retirer la clé') : null),
  el('p', { class: 'small muted' }, 'Ce produit utilise l\'API TMDB mais n\'est ni approuvé ni certifié par TMDB.'));
}

async function adminState() {
  return Promise.all([['movie', 'Radarr', app.radarr], ['series', 'Sonarr', app.sonarr]].map(async ([kind, name, on]) => {
    if (!on) return el('div', { class: 'section' }, el('h2', {}, name), el('p', { class: 'muted' }, 'Non configuré.'));
    let s;
    try { s = await call('admin:status', kind); } catch (e) { return el('div', { class: 'section' }, el('h2', {}, name), el('p', { class: 'bad select' }, e.message)); }
    const cmd = (label, id) => el('button', { onclick: (e) => act(e.target, () => call('admin:command', { kind, name: id })) }, label);
    return el('div', { class: `section ${kind}` }, el('div', { class: 'row between' }, el('h2', {}, `${name} ${s.version}`), el('span', { class: s.health.length ? 'bad' : 'good' }, s.health.length ? plural(s.health.length, 'alerte', 'alertes') : 'Aucune alerte')),
      s.health.map((h) => el('p', { class: 'notice select' }, h.message)),
      s.disks.map((d) => el('div', {}, el('div', { class: 'row between small' }, el('span', { class: 'select' }, d.path), el('span', { class: 'muted' }, `${size(d.free)} libres sur ${size(d.total)}`)),
        el('progress', { max: d.total || 1, value: d.total - d.free, 'aria-label': `Espace utilisé sur ${d.path}` }))),
      el('div', { class: 'row' }, cmd('Vérifier les flux RSS', 'RssSync'), cmd('Actualiser les téléchargements', 'RefreshMonitoredDownloads'), cmd('Créer une sauvegarde', 'Backup')));
  }));
}

function updateStatus() {
  const u = app.update, box = el('div', { class: 'section' }, el('h2', {}, `Version installée : ${u.current}`));
  const text = { idle: 'Pas encore vérifié.', checking: 'Vérification…', none: 'Vous avez la dernière version.', available: `La version ${u.version} est disponible.`, downloading: `Téléchargement : ${u.percent} %`, ready: `La version ${u.version} est prête. L'app va redémarrer pour l'installer.`, error: u.error }[u.status];
  box.append(el('p', { class: u.status === 'error' ? 'bad select' : 'muted' }, text));
  if (u.notes && u.status === 'available') box.append(el('p', { class: 'notice select notes' }, u.notes));
  if (u.status === 'downloading') box.append(el('progress', { max: 100, value: u.percent, 'aria-label': 'Téléchargement de la mise à jour' }));
  const btn = (label, name, primary) => el('button', { class: primary ? 'primary' : '', onclick: (e) => act(e.target, async () => { await call(name); }) }, label);
  if (u.status === 'available') box.append(el('div', {}, btn('Télécharger la mise à jour', 'update:download', true)));
  else if (u.status === 'ready') box.append(el('div', {}, btn('Installer et redémarrer', 'update:install', true)));
  else if (!['checking', 'downloading'].includes(u.status)) box.append(el('div', { class: 'row' }, btn('Vérifier maintenant', 'update:check'), el('button', { onclick: () => openNews() }, 'Voir les nouveautés')));
  return box;
}
let updateBox = null;
async function adminUpdate(conf) {
  const c = conf.update;
  app = await call('state');
  updateBox = el('div', {}, updateStatus());
  const type = el('select', {}, [['none', 'Aucune'], ['generic', 'Mon serveur (dossier web en https)'], ['github', 'GitHub (dépôt public)']].map(([v, l]) => el('option', { value: v, selected: v === c.type }, l)));
  const url = field('Adresse du dossier contenant latest.yml', el('input', { value: c.url, placeholder: 'https://mondomaine.fr/entracte' }), 'wide');
  const repo = field('Dépôt', el('input', { value: c.repo, placeholder: 'proprietaire/depot' }), 'wide');
  const auto = check('Vérifier et télécharger automatiquement, au démarrage et toutes les 6 heures', c.auto);
  const sync = () => { url.hidden = type.value !== 'generic'; repo.hidden = type.value !== 'github'; };
  type.addEventListener('change', sync); sync();
  return [updateBox, el('form', { class: 'section', onsubmit: (e) => {
    e.preventDefault();
    act(e.submitter, async () => {
      await call('admin:save', { section: 'update', patch: { type: type.value, url: url.querySelector('input').value, repo: repo.querySelector('input').value, auto: auto.input.checked } });
      return { message: 'Source de mise à jour enregistrée.' };
    });
  } }, el('h2', {}, 'Source des mises à jour'), el('div', { class: 'form' }, field('Origine', type, 'wide'), url, repo), auto, el('div', {}, el('button', { class: 'primary' }, 'Enregistrer')))];
}

async function adminGeneral(conf) {
  const g = conf.general;
  const toggle = (label, key) => { const c = check(label, g[key]); c.input.addEventListener('change', () => act(c.input, () => call('admin:save', { section: 'general', patch: { [key]: c.input.checked } }))); return c; };
  const pin = el('input', { type: 'password', inputMode: 'numeric', autocomplete: 'new-password', maxLength: 12, placeholder: '4 à 12 chiffres' });
  const setPin = async (button, value) => { if (await act(button, async () => { app = await call('admin:pin', value); return { message: value ? 'Code enregistré.' : 'Code retiré.' }; })) go('admin', 'general'); };
  return [
    el('div', { class: 'section' }, el('h2', {}, 'Comportement'), toggle('Rester près de l\'horloge quand on ferme la fenêtre (nécessaire à la programmation)', 'tray'), toggle('Démarrer avec Windows, en arrière-plan', 'autostart'), toggle('Afficher les notifications', 'notifications')),
    el('form', { class: 'section', onsubmit: (e) => { e.preventDefault(); if (!pin.value) return toast('Entrez un code.', true); setPin(e.submitter, pin.value); } },
      el('h2', {}, 'Code d\'administration'), el('p', { class: 'muted' }, app.pin ? 'Un code protège les réglages et la suppression de titres.' : 'Sans code, toute personne utilisant ce PC peut modifier les réglages et supprimer des titres.'),
      field(app.pin ? 'Nouveau code' : 'Code', pin), el('div', { class: 'row' }, el('button', { class: 'primary' }, 'Enregistrer le code'), app.pin ? el('button', { type: 'button', class: 'danger', onclick: (e) => setPin(e.target, null) }, 'Retirer le code') : null)),
    el('div', { class: 'section' }, el('h2', {}, 'Tutoriel'), el('p', { class: 'muted' }, 'La présentation de l\'app et la connexion des serveurs, étape par étape.'), el('div', {}, el('button', { onclick: () => openTutorial() }, 'Revoir le tutoriel'))),
    el('div', { class: 'section' }, el('h2', {}, 'Données de l\'app'), el('p', { class: 'muted' }, 'Réglages et programmations. Les clés API y sont chiffrées pour votre compte Windows.'), el('div', {}, el('button', { onclick: (e) => act(e.target, () => call('admin:folder')) }, 'Ouvrir le dossier')))
  ];
}

/* ---------- Tutoriel ---------- */
const lines = (...items) => el('dl', { class: 'guide' }, items.map(([t, d]) => el('div', {}, el('dt', {}, t), el('dd', {}, d))));
const keyHelp = (name) => el('p', { class: 'muted' }, `Ouvrez ${name} dans votre navigateur, puis Settings > General : la clé API est dans la partie Security. L'adresse est celle que vous utilisez pour ouvrir ${name}.`);
const TUTORIAL = [
  { title: 'Bienvenue dans Entracte', body: () => [
    el('p', {}, 'Entracte pilote Radarr et Sonarr, installés sur votre serveur, sans passer par leur site.'),
    lines(['Radarr', 'cherche et télécharge les films.'], ['Sonarr', 'cherche et télécharge les séries.'], ['Entracte', 'leur envoie vos demandes, tout de suite ou à l\'heure de votre choix. Les fichiers arrivent sur votre serveur.'])] },
  { title: 'Connecter Radarr', setup: true, body: (c, again) => [keyHelp('Radarr'), serverForm('radarr', 'movie', 'Radarr (films)', 'https://radarr.mondomaine.fr ou http://ip:7878', c.radarr, again)], ready: () => app.radarr },
  { title: 'Connecter Sonarr', setup: true, body: (c, again) => [keyHelp('Sonarr'), serverForm('sonarr', 'series', 'Sonarr (séries)', 'https://sonarr.mondomaine.fr ou http://ip:8989', c.sonarr, again)], ready: () => app.sonarr },
  { title: 'Ajouter TMDB', setup: true, body: (c, again) => [el('p', { class: 'muted' }, 'Sur themoviedb.org, créez un compte gratuit, puis demandez une clé dans Paramètres > API.'), tmdbForm(c.tmdb, again)], ready: () => app.tmdb },
  { title: 'Lancer ou programmer', body: () => [lines(
    ['Calendrier', 'Les sorties cinéma, numériques et télé, par jour, semaine ou mois. Avec une clé TMDB.'],
    ['Chercher', 'Tapez un titre dans la barre du haut (Ctrl + K), puis ouvrez une affiche.'],
    ['Télécharger maintenant', 'Radarr ou Sonarr prend la meilleure version selon la qualité choisie.'],
    ['Choisir la version', 'Vous comparez les fichiers trouvés et prenez celui que vous voulez.'],
    ['Programmer', 'Vous fixez une date et une heure. Entracte doit rester ouverte, même réduite près de l\'horloge.'])] },
  { title: 'Suivre et régler', body: () => [lines(
    ['Téléchargements', 'La progression en direct et l\'activité récente.'],
    ['Bibliothèque', 'Tout ce que contient votre serveur, et ce qui manque encore.'],
    ['Programmation', 'Les lancements prévus, à avancer ou à retirer.'],
    ['Administration', 'Les serveurs, les mises à jour et le code de protection. Ce tutoriel s\'y retrouve dans Général.'])] }
];
async function openTutorial(index = 0) {
  const mine = ++modalToken;
  app = await call('state');
  // Administration verrouillée : les étapes de connexion ne sont pas accessibles.
  const steps = TUTORIAL.filter((s) => app.unlocked || !s.setup);
  const step = steps[index], last = index === steps.length - 1;
  const conf = step.setup ? await call('admin:config') : null;
  if (mine !== modalToken) return;
  const next = el('button', { class: !step.setup || step.ready() ? 'primary' : '', onclick: () => (last ? $('modal').close() : openTutorial(index + 1)) },
    last ? 'Commencer' : step.setup && !step.ready() ? 'Plus tard' : 'Suivant');
  openModal(el('div', { class: 'body' }, el('p', { class: 'small muted' }, `Étape ${index + 1} sur ${steps.length}`), el('h1', {}, step.title),
    step.body(conf, () => openTutorial(index)),
    el('div', { class: 'row between' }, index ? el('button', { onclick: () => openTutorial(index - 1) }, 'Retour') : el('span'), next)));
  $('modal').classList.add('tutorial');
  $('modal').querySelector('.close').textContent = 'Passer';
  if (!step.setup) next.focus();
}
$('modal').addEventListener('close', async () => {
  if (!$('modal').classList.contains('tutorial')) return;
  $('modal').classList.remove('tutorial');
  await call('tutorial:done').catch((e) => toast(e.message, true));
  home();
});

/* ---------- Démarrage ---------- */
const home = () => go(app.radarr || app.sonarr || app.tmdb ? 'discover' : 'admin');
$('search').addEventListener('submit', (e) => { e.preventDefault(); const q = $('q').value.trim(); if (q) go('search', q); });
document.addEventListener('keydown', (e) => { if (e.ctrlKey && e.key.toLowerCase() === 'k' && !$('modal').open) { e.preventDefault(); $('q').focus(); $('q').select(); } });
window.api.on('jobs', (list) => { jobs = list; drawNav(); if (page === 'schedule') go('schedule'); });
window.api.on('update', (u) => { app.update = u; drawNav(); if (updateBox?.isConnected) updateBox.replaceChildren(updateStatus()); });
(async () => {
  [app, jobs] = await Promise.all([call('state'), call('jobs')]);
  home();
  if (!app.tutorialDone) openTutorial();
  else if (app.news) { await openNews(true); await call('news:seen'); }
})();
