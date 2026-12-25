'use strict';
// Pilote la vraie application contre de faux serveurs. Captures dans le dossier passé en argument.
const fs = require('fs'), os = require('os'), path = require('path'), assert = require('node:assert/strict');
const { _electron } = require('playwright-core');
const { mock, mockTmdb, KEY } = require('./mock');
const out = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'dlapp-ui-'));
(async () => {
  const radarr = await mock('movie'), sonarr = await mock('series');
  const d = new Date(), week = Array.from({ length: 7 }, (_, n) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate() - (d.getDay() + 6) % 7 + n, 12); return x.toISOString().slice(0, 10); });
  const tmdb = await mockTmdb(week);
  const env = { ENTRACTE_TMDB_URL: tmdb.url, ...process.env, ENTRACTE_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'dlapp-data-')) };
  delete env.ELECTRON_RUN_AS_NODE;
  const app = await _electron.launch({ args: [path.join(__dirname, '..')], env });
  let code = 0;
  try {
    const w = await app.firstWindow(); w.setDefaultTimeout(8000);
    const problems = [];
    w.on('console', (m) => { if (m.type() === 'error') problems.push(m.text()); });
    w.on('pageerror', (e) => problems.push(e.message));
    const shot = (n) => w.screenshot({ path: path.join(out, `${n}.png`) });
    const nav = (n) => w.locator('#nav button', { hasText: n }).click();

    // Première ouverture : le tutoriel connecte les deux serveurs.
    const dlg = w.locator('dialog'), next = () => dlg.getByText('Suivant', { exact: true }).click();
    await dlg.getByText('Bienvenue dans Entracte').waitFor(); await shot('t1'); await next();
    for (const [name, s] of [['Radarr (films)', radarr], ['Sonarr (séries)', sonarr]]) {
      const f = dlg.locator('form.section', { hasText: name });
      await f.locator('input').nth(0).fill(s.url); await f.locator('input').nth(1).fill(KEY);
      await f.getByText('Tester et enregistrer').click();
      await f.getByText('Qualité par défaut').waitFor(); await shot(`t-${name.slice(0, 6)}`); await next();
    }
    await dlg.getByText('Ajouter TMDB').waitFor(); await shot('t4'); await dlg.getByText('Plus tard').click();
    await dlg.getByText('Lancer ou programmer').waitFor(); await shot('t5'); await next();
    await dlg.getByText('Suivre et régler').waitFor(); await shot('t6'); await dlg.getByText('Commencer').click();
    await w.locator('h1', { hasText: 'Découvrir' }).waitFor();
    await w.reload(); await w.locator('h1', { hasText: 'Découvrir' }).waitFor();
    assert.equal(await dlg.evaluate((d) => d.open), false);
    await nav('Administration'); await w.locator('#view').getByText('Qualité par défaut').nth(1).waitFor();
    await shot('1-admin');

    await w.fill('#q', 'marées'); await w.press('#q', 'Enter');
    await w.locator('.card', { hasText: 'Les Marées' }).waitFor(); await shot('2-recherche');
    await w.locator('.card', { hasText: 'Les Marées' }).click();
    await w.getByText('Télécharger maintenant').waitFor(); await shot('3-fiche');
    await w.getByText('Télécharger maintenant').click();
    await w.locator('.toast', { hasText: 'recherche lancée' }).waitFor();
    assert.equal(radarr.library.length, 1);

    await w.locator('.card', { hasText: 'Archipel' }).click();
    await w.getByText('Saison 2').waitFor(); await shot('4-serie');
    await w.locator('dialog').getByText('Programmer', { exact: true }).click();
    await w.locator('.toast', { hasText: 'Programmé' }).waitFor();
    assert.equal(sonarr.library.length, 0);
    await nav('Programmation'); await w.getByText('Lancer maintenant').waitFor(); await shot('5-programmation');
    await w.getByText('Lancer maintenant').click(); await w.getByText('Terminés').waitFor();
    assert.deepEqual(sonarr.library[0].seasons.map((s) => s.monitored), [false, true, true]);

    radarr.queue = [{ id: 9, downloadId: 'B', title: 'Les.Marees.1080p', size: 4e9, sizeleft: 1.4e9, timeleft: '00:12:30', status: 'downloading', trackedDownloadStatus: 'ok', downloadClient: 'qBittorrent', movie: { title: 'Les Marées' }, quality: { quality: { name: 'WEBDL-1080p' } } }];
    await nav('Téléchargements'); await w.getByText('65 %').waitFor(); await shot('6-file');
    await w.locator('#view').getByText('Annuler').click(); await w.getByText('Annuler le téléchargement').click();
    await w.getByText('Aucun téléchargement en cours').waitFor();

    await nav('Bibliothèque'); await w.locator('.card', { hasText: 'Les Marées' }).click();
    await w.getByText('Choisir la version').click(); await w.getByText('Exemple.2021.1080p.WEB').waitFor(); await shot('7-versions');
    await w.getByText('Prendre').first().click(); await w.getByText('Envoyé', { exact: true }).waitFor();
    assert.deepEqual(radarr.log.at(-1).body, { guid: 'g1', indexerId: 3 });
    await w.locator('dialog .close').click();

    await nav('Calendrier'); await w.getByText('Ajouter la clé').click();
    const t = w.locator('form.section', { hasText: 'TMDB (facultatif)' });
    await t.locator('input').fill(KEY); await t.getByText('Tester et enregistrer').click(); await t.getByText('Retirer la clé').waitFor();
    const view = (n) => w.locator('.tabs').getByText(n, { exact: true }).click();
    await nav('Calendrier'); await w.locator('.week').getByText('Grand Large').first().waitFor(); await shot('10-semaine');
    await w.getByText('Afficher plus de sorties').click(); await w.locator('.week').getByText('Le Grand Plateau').first().waitFor();
    await w.getByText('Tout est affiché.').waitFor();
    await w.locator('#view select').selectOption('talk'); await w.getByText('1 sortie affichée').waitFor();
    await w.locator('#view select').selectOption('all');
    await view('Mois'); await w.locator('.month .entry', { hasText: 'Grand Large' }).waitFor(); await shot('11-mois');
    await w.locator('.month .entry', { hasText: 'Archipel' }).first().click(); await dlg.getByText('Saison 2').waitFor();
    assert.deepEqual(await dlg.locator('.seasons input:checked').evaluateAll((l) => l.map((x) => x.value)), ['2']);
    await dlg.locator('.close').click();
    await w.locator('.month .daybtn.today').click(); await w.locator('.tabs button[aria-pressed=true]', { hasText: 'Jour' }).waitFor(); await w.getByText(/sorties? affichée/).waitFor(); await shot('12-jour');
    await view('Liste'); await w.locator('h2.today').waitFor(); await shot('13-liste');
    await w.getByText('Suivant', { exact: true }).click(); await w.getByText('Aucune sortie').nth(6).waitFor();

    // Carte de mise à jour et nouveautés, avec un état simulé.
    await app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0].webContents.send('update', { status: 'ready', version: '9.0.0', current: '1.0.0', percent: 100 }));
    await w.locator('#nav').getByText('Installer et redémarrer').waitFor();
    await w.locator('#nav .version').click(); await dlg.getByText('Version 1.0.2').waitFor(); await shot('14-nouveautes'); await dlg.locator('.close').click();

    await nav('Administration'); await w.locator('.tabs').getByText('État du serveur').click();
    await w.getByText('Un indexeur est indisponible.').waitFor(); await shot('8-etat');
    await w.locator('.tabs').getByText('Mises à jour').click(); await w.getByText('Version installée').waitFor();
    await w.locator('select').selectOption('generic'); await shot('9-maj');
    await w.locator('.tabs').getByText('Général').click();
    await w.fill('input[type=password]', '1234'); await w.getByText('Enregistrer le code').click();
    await w.getByText('Verrouiller', { exact: true }).click();
    const locked = await w.evaluate(() => window.api.call('admin:config'));
    assert.equal(locked.code, 'LOCKED');
    await w.evaluate(() => openTutorial()); await dlg.getByText('Étape 1 sur 3').waitFor(); await dlg.locator('.close').click();
    await nav('Administration'); await w.fill('input[type=password]', '1234'); await w.getByText('Déverrouiller').click();
    await w.getByText('Radarr (films)').waitFor();
    assert.deepEqual(problems, []);
    console.log('UI OK', out);
  } catch (e) { code = 1; console.error(e); await (await app.firstWindow()).screenshot({ path: path.join(out, 'echec.png') }).catch(() => {}); console.log(out); }
  await app.evaluate(({ app: a }) => a.quit()).catch(() => {});
  radarr.close(); sonarr.close(); tmdb.close();
  process.exit(code);
})();
