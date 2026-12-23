'use strict';
// Les réglages et secrets de l'ancienne app restent lisibles après la reprise.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('node:assert/strict');
const { _electron } = require('playwright-core');
const { mock, KEY } = require('./mock');
const dir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'entracte-mig-'));
(async () => {
  const radarr = await mock('movie'), old = dir(), fresh = dir();
  const run = async (env, fn) => {
    env = { ...process.env, ...env }; delete env.ELECTRON_RUN_AS_NODE;
    const app = await _electron.launch({ args: [path.join(__dirname, '..')], env });
    try { return await fn(await app.firstWindow()); } finally {
      const closed = app.waitForEvent('close');
      await app.evaluate(({ app: a }) => { setTimeout(() => a.quit(), 50); }); await closed;
    }
  };
  await run({ ENTRACTE_DATA: old }, (w) => w.evaluate((patch) => window.api.call('admin:save', { section: 'radarr', patch }), { url: radarr.url, apiKey: KEY }));
  const r = await run({ ENTRACTE_DATA: fresh, ENTRACTE_OLD_DATA: old }, (w) => w.evaluate(() => window.api.call('admin:status', 'movie')));
  radarr.close();
  assert.equal(r.ok, true, r.error);
  assert.ok(fs.existsSync(path.join(old, 'config.json')));
  console.log('MIGRATION OK');
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });
