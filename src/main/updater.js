'use strict';
const { AppError } = require('./http');

/** Enveloppe electron-updater : l'utilisateur déclenche le téléchargement et l'installation. */
class Updater {
  constructor({ autoUpdater, packaged, version, onState, beforeInstall }) {
    this.au = autoUpdater; this.packaged = packaged; this.onState = onState; this.beforeInstall = beforeInstall;
    this.state = { status: 'idle', current: version, version: null, notes: '', percent: 0, error: '' };
    const au = autoUpdater;
    au.autoDownload = false;
    au.autoInstallOnAppQuit = true;
    au.on('update-available', (i) => this.set({ status: 'available', version: i.version, notes: plain(i.releaseNotes) }));
    au.on('update-not-available', () => this.set({ status: 'none' }));
    au.on('download-progress', (p) => this.set({ status: 'downloading', percent: Math.round(p.percent) }));
    au.on('update-downloaded', (i) => this.set({ status: 'ready', version: i.version, percent: 100 }));
    au.on('error', (e) => this.set({ status: 'error', error: explain(e) }));
  }
  set(patch) { this.state = { ...this.state, error: '', ...patch }; this.onState(this.state); }
  async check(conf) {
    if (['checking', 'downloading', 'ready'].includes(this.state.status)) return this.state;
    if (conf.type === 'none') throw new AppError('Aucune source de mise à jour configurée.');
    if (!this.packaged) throw new AppError('Les mises à jour ne fonctionnent que dans l\'application installée.');
    if (conf.type === 'github') { const [owner, repo] = conf.repo.split('/'); this.au.setFeedURL({ provider: 'github', owner, repo }); }
    else this.au.setFeedURL({ provider: 'generic', url: conf.url });
    this.set({ status: 'checking' });
    try { await this.au.checkForUpdates(); } catch (e) { this.set({ status: 'error', error: explain(e) }); }
    return this.state;
  }
  /** Vérifie puis, si `conf.auto`, télécharge sans attendre de clic. */
  async refresh(conf) {
    const s = await this.check(conf);
    return s.status === 'available' && conf.auto ? this.download() : s;
  }
  async download() {
    if (this.state.status !== 'available') throw new AppError('Aucune mise à jour à télécharger.');
    this.set({ status: 'downloading', percent: 0 });
    try { await this.au.downloadUpdate(); } catch (e) { this.set({ status: 'error', error: explain(e) }); }
    return this.state;
  }
  install() {
    if (this.state.status !== 'ready') throw new AppError('La mise à jour n\'est pas encore téléchargée.');
    this.beforeInstall();
    this.au.quitAndInstall(true, true);
  }
}

function plain(notes) {
  const text = Array.isArray(notes) ? notes.map((n) => n.note).join('\n') : notes || '';
  return text.replace(/<li>/g, '• ').replace(/<[^>]+>/g, '')
    .replace(/&(amp|lt|gt|quot|#39|nbsp);/g, (_m, c) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': '\'', nbsp: ' ' })[c])
    .replace(/\n\s*\n+/g, '\n').trim().slice(0, 2000);
}
function explain(e) {
  const m = String(e?.message || e);
  if (/404|ERR_UPDATER_CHANNEL_FILE_NOT_FOUND|LATEST_VERSION_NOT_FOUND/.test(m)) return 'Aucune version publiée à cette adresse (latest.yml introuvable).';
  if (/sha512|checksum/i.test(m)) return 'Le fichier téléchargé est corrompu ou modifié : mise à jour refusée.';
  if (/ERR_NAME_NOT_RESOLVED|ENOTFOUND|ECONNREFUSED|ERR_CONNECTION|ERR_INTERNET/.test(m)) return 'Serveur de mise à jour injoignable.';
  return m.split('\n')[0].slice(0, 300);
}

module.exports = { Updater };
