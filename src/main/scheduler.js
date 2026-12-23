'use strict';
const path = require('path');
const crypto = require('crypto');
const { AppError } = require('./http');
const { readJson, writeJson } = require('./store');

const MAX_ATTEMPTS = 5;
const RETRY_MS = 5 * 60 * 1000;

/** Téléchargements programmés. Une date passée pendant que l'app était fermée est rattrapée au lancement. */
class Scheduler {
  constructor(dir, run, { onChange = () => {}, onDone = () => {}, now = Date.now } = {}) {
    this.file = path.join(dir, 'jobs.json');
    this.run = run; this.onChange = onChange; this.onDone = onDone; this.now = now;
    this.busy = false;
    this.jobs = readJson(this.file, []);
    // Interrompu en plein envoi : on recommence, download() supporte la répétition.
    for (const j of this.jobs) if (j.status === 'running') j.status = 'pending';
  }
  start() { this.timer = setInterval(() => this.tick(), 15000); this.tick(); }
  stop() { clearInterval(this.timer); }
  changed() { writeJson(this.file, this.jobs); this.onChange(this.jobs); }
  list() { return [...this.jobs].sort((a, b) => a.runAt - b.runAt); }

  add({ request, title, poster, runAt }) {
    runAt = Number(runAt);
    if (!Number.isFinite(runAt)) throw new AppError('Date invalide.');
    if (runAt < this.now() - 60000) throw new AppError('Cette date est déjà passée.');
    const job = { id: crypto.randomUUID(), request, title, poster: poster || null, runAt, nextAt: runAt, status: 'pending', attempts: 0, message: '' };
    this.jobs.push(job);
    this.changed();
    return job;
  }
  find(id) { const j = this.jobs.find((x) => x.id === id); if (!j) throw new AppError('Programmation introuvable.'); return j; }
  remove(id) {
    if (this.find(id).status === 'running') throw new AppError('Envoi en cours, réessayez dans un instant.');
    this.jobs = this.jobs.filter((j) => j.id !== id);
    this.changed();
  }
  async runNow(id) {
    const j = this.find(id);
    if (j.status === 'running') return;
    Object.assign(j, { status: 'pending', nextAt: this.now(), attempts: 0 });
    this.changed();
    await this.tick();
  }
  async tick() {
    if (this.busy) return;
    this.busy = true;
    try {
      let job;
      while ((job = this.jobs.find((j) => j.status === 'pending' && j.nextAt <= this.now()))) {
        job.status = 'running'; job.attempts++;
        this.changed();
        try {
          job.message = (await this.run(job.request)).message;
          job.status = 'done';
        } catch (e) {
          job.message = e.message;
          if (e.code === 'NETWORK' && job.attempts < MAX_ATTEMPTS) { job.status = 'pending'; job.nextAt = this.now() + RETRY_MS; }
          else job.status = 'failed';
        }
        this.changed();
        if (job.status !== 'pending') this.onDone(job);
      }
    } finally { this.busy = false; }
  }
}

module.exports = { Scheduler };
