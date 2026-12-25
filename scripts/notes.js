'use strict';
// Affiche les nouveautés de la version courante, pour la page de la release GitHub.
const { version } = require('../package.json');
const entry = require('../src/changelog.json').find((e) => e.version === version);
if (!entry) { console.error(`Ajoutez la version ${version} dans src/changelog.json`); process.exit(1); }
console.log(entry.notes.map((n) => `- ${n}`).join('\n'));
