'use strict';
const path = require('path');
const { pathToFileURL } = require('url');
const { app, BrowserWindow, ipcMain, safeStorage, shell, Tray, Menu, nativeImage, Notification } = require('electron');
const { autoUpdater } = require('electron-updater');
const { Store } = require('./store');
const { Service, testServer, testTmdb } = require('./service');
const { Scheduler } = require('./scheduler');
const { Updater } = require('./updater');
const { AppError } = require('./http');
const { migrate } = require('./migrate');
const changelog = require('../changelog.json');

if (process.env.ENTRACTE_DATA) app.setPath('userData', process.env.ENTRACTE_DATA);
app.setAppUserModelId('app.entracte.desktop');

const ICON = path.join(__dirname, '../../build/icon.png');
const PAGE = path.join(__dirname, '../renderer/index.html');
const PAGE_URL = pathToFileURL(PAGE).href;
let win, tray, store, service, scheduler, updater;
let quitting = false;
let unlocked = false;

if (!app.requestSingleInstanceLock()) app.quit();
else {
  const old = process.env.ENTRACTE_DATA ? process.env.ENTRACTE_OLD_DATA : path.join(app.getPath('appData'), 'Download App');
  try { if (old) migrate(old, app.getPath('userData')); } catch (e) { console.error('Reprise des réglages impossible', e); }
  app.on('second-instance', showWindow);
  app.on('before-quit', () => { quitting = true; });
  app.on('window-all-closed', () => app.quit());
  app.whenReady().then(start);
}

const send = (channel, data) => { if (win && !win.isDestroyed()) win.webContents.send(channel, data); };
function notify(title, body) {
  if (store.get().general.notifications && Notification.isSupported()) {
    const n = new Notification({ title, body, icon: ICON });
    n.on('click', showWindow);
    n.show();
  }
}

function start() {
  Menu.setApplicationMenu(null);
  store = new Store(app.getPath('userData'), {
    encrypt: (s) => safeStorage.encryptString(s).toString('base64'),
    decrypt: (s) => safeStorage.decryptString(Buffer.from(s, 'base64'))
  });
  service = new Service(() => store.get(), { tmdbBase: app.isPackaged ? undefined : process.env.ENTRACTE_TMDB_URL });
  scheduler = new Scheduler(app.getPath('userData'), (r) => service.download(r), {
    onChange: () => send('jobs', scheduler.list()),
    onDone: (j) => notify(j.status === 'done' ? 'Téléchargement programmé lancé' : 'Échec d\'un téléchargement programmé', `${j.title} : ${j.message}`)
  });
  updater = new Updater({
    autoUpdater, packaged: app.isPackaged, version: app.getVersion(),
    onState: (s) => send('update', s),
    beforeInstall: () => { quitting = true; }
  });
  registerIpc();
  createWindow();
  applyGeneral();
  scheduler.start();
  autoCheck();
  setInterval(autoCheck, 6 * 3600 * 1000);
  watchImports();
  setInterval(watchImports, 60 * 1000);
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 820, minWidth: 900, minHeight: 600, show: false,
    title: 'Entracte', icon: ICON, backgroundColor: '#101415',
    titleBarStyle: 'hidden', titleBarOverlay: { color: '#101415', symbolColor: '#c8d0ce', height: 40 },
    webPreferences: { preload: path.join(__dirname, '../preload.js'), contextIsolation: true, sandbox: true, nodeIntegration: false }
  });
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e) => e.preventDefault());
  win.webContents.session.setPermissionRequestHandler((_w, _p, cb) => cb(false));
  win.once('ready-to-show', () => { if (!process.argv.includes('--hidden')) win.show(); });
  win.on('close', (e) => {
    if (!quitting && store.get().general.tray) { e.preventDefault(); win.hide(); }
  });
  win.loadFile(PAGE);
}
function showWindow() { if (!win) return; if (win.isMinimized()) win.restore(); win.show(); win.focus(); }

function applyGeneral() {
  const g = store.get().general;
  if (g.tray && !tray) {
    tray = new Tray(nativeImage.createFromPath(ICON).resize({ width: 16, height: 16 }));
    tray.setToolTip('Entracte');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: 'Ouvrir', click: showWindow }, { type: 'separator' }, { label: 'Quitter', click: () => app.quit() }
    ]));
    tray.on('click', showWindow);
  } else if (!g.tray && tray) { tray.destroy(); tray = null; }
  if (app.isPackaged) app.setLoginItemSettings({ openAtLogin: !!g.autostart, args: ['--hidden'] });
}

async function autoCheck() {
  const u = store.get().update;
  if (!app.isPackaged || !u.auto || u.type === 'none') return;
  const before = updater.state.status;
  const s = await updater.refresh(u).catch(() => null);
  if (s?.status === 'ready' && before !== 'ready') notify('Mise à jour prête', `Entracte ${s.version} s'installe d'un clic depuis le menu de l'app.`);
}

let lastImport = null;
async function watchImports() {
  try {
    const { items, errors } = await service.history(30);
    if (errors.length) return;
    const latest = items[0]?.date || new Date(0).toISOString();
    if (lastImport !== null) {
      const fresh = new Map();
      for (const i of items) if (i.date > lastImport && i.event === 'downloadFolderImported') fresh.set(i.title, i);
      for (const title of fresh.keys()) notify('Téléchargement terminé', title);
    }
    lastImport = latest;
  } catch { /* serveur absent ou non configuré : nouvel essai dans une minute */ }
}

function registerIpc() {
  const state = () => {
    const c = store.get();
    return {
      version: app.getVersion(), packaged: app.isPackaged,
      radarr: service.configured('movie'), sonarr: service.configured('series'), tmdb: !!c.tmdb.apiKey,
      pin: !!c.pin, unlocked: !c.pin || unlocked, tutorialDone: c.general.tutorialDone, news: c.general.tutorialDone && c.general.lastVersion !== app.getVersion(), update: updater.state
    };
  };
  const handle = (name, fn, admin = false) => ipcMain.handle(name, async (event, arg) => {
    try {
      if (event.senderFrame?.url.split('#')[0] !== PAGE_URL) throw new AppError('Origine refusée.');
      if (admin && store.get().pin && !unlocked) throw new AppError('Administration verrouillée : entrez le code.', 'LOCKED');
      return { ok: true, data: await fn(arg) };
    } catch (e) {
      if (!(e instanceof AppError)) console.error(name, e);
      return { ok: false, error: e.message, code: e.code };
    }
  });

  handle('state', state);
  // Hors administration : le tutoriel doit pouvoir se fermer même si un code est défini.
  handle('tutorial:done', () => { store.update('general', { tutorialDone: true, lastVersion: app.getVersion() }); });
  handle('news', () => changelog);
  handle('news:seen', () => { store.update('general', { lastVersion: app.getVersion() }); });
  handle('discover', () => service.discover());
  handle('calendar', (r) => service.calendar(r));
  handle('search', (t) => service.search(t));
  handle('library', () => service.library());
  handle('details', (r) => service.details(r));
  handle('download', (r) => service.download(r));
  handle('releases', (r) => service.releases(r));
  handle('grab', (r) => service.grab(r));
  handle('queue', () => service.queue());
  handle('queue:remove', (r) => service.removeQueue(r));
  handle('history', () => service.history());
  handle('jobs', () => scheduler.list());
  handle('jobs:add', (j) => scheduler.add(j));
  handle('jobs:remove', (id) => scheduler.remove(id));
  handle('jobs:run', (id) => scheduler.runNow(id));

  let nextTry = 0;
  handle('unlock', (pin) => {
    if (Date.now() < nextTry) throw new AppError('Patientez quelques secondes avant de réessayer.');
    if (!store.checkPin(pin)) { nextTry = Date.now() + 2000; throw new AppError('Code incorrect.'); }
    unlocked = true;
    return state();
  });
  handle('lock', () => { unlocked = false; return state(); });

  handle('library:remove', (r) => service.removeFromLibrary(r), true);
  handle('admin:config', () => store.public(), true);
  handle('admin:save', ({ section, patch }) => {
    store.update(section, patch);
    if (section === 'general') applyGeneral();
    if (section === 'radarr' || section === 'sonarr') lastImport = null;
    return store.public();
  }, true);
  handle('admin:test', ({ section, patch }) => {
    const conf = store.merge(section, patch);
    return section === 'tmdb' ? testTmdb(conf.apiKey, service.tmdbBase) : testServer(section === 'radarr' ? 'movie' : 'series', conf);
  }, true);
  handle('admin:options', (kind) => service.options(kind), true);
  handle('admin:status', (kind) => service.serverStatus(kind), true);
  handle('admin:command', ({ kind, name }) => service.command(kind, name), true);
  handle('admin:pin', (pin) => { store.setPin(pin); unlocked = true; return state(); }, true);
  handle('admin:folder', () => shell.openPath(app.getPath('userData')), true);
  // Accessibles sans code : seul le choix de la source est réservé à l'administration.
  handle('update:check', () => updater.refresh(store.get().update));
  handle('update:download', () => updater.download());
  handle('update:install', () => updater.install());
}
