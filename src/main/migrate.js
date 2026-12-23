'use strict';
const fs = require('fs');
const path = require('path');

/**
 * Reprend les réglages de « Download App », premier nom d'Entracte.
 * « Local State » contient la clé qui déchiffre les secrets : à copier avant que l'app soit prête.
 */
function migrate(from, to) {
  if (!fs.existsSync(path.join(from, 'config.json')) || fs.existsSync(path.join(to, 'config.json'))) return false;
  fs.mkdirSync(to, { recursive: true });
  // config.json en dernier : sa présence marque la reprise comme terminée.
  for (const f of ['Local State', 'jobs.json', 'config.json']) {
    if (fs.existsSync(path.join(from, f))) fs.copyFileSync(path.join(from, f), path.join(to, f));
  }
  return true;
}
module.exports = { migrate };
