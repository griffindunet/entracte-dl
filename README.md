# Entracte

Application Windows pour chercher, lancer et programmer des téléchargements avec Radarr et Sonarr.

## Première ouverture

1. Téléchargez et installez `Entracte-Setup-x.y.z.exe` depuis la [dernière version](https://github.com/griffindunet/entracte-dl/releases/latest). L'installateur n'est pas signé : Windows affiche un avertissement SmartScreen (Informations complémentaires > Exécuter quand même).
2. Dans **Administration > Serveurs**, entrez l'adresse et la clé API de chaque service. La clé se trouve dans Radarr ou Sonarr, sous Settings > General.
3. Facultatif : ajoutez une clé TMDB pour le calendrier des sorties, les tendances et les résumés en français.

Au premier lancement, les réglages de « Download App » (ancien nom) sont repris automatiquement.

Les réglages sont dans `%APPDATA%\Entracte`. Code d'administration oublié : quittez l'app, puis remplacez la valeur de `"pin"` par `null` dans `config.json`. Ce code évite les fausses manœuvres, il ne protège pas contre quelqu'un qui a accès à votre session Windows.

## Publier une mise à jour

Décrivez d'abord la nouvelle version dans `src/changelog.json` : ce texte sert de patch note dans l'app et sur GitHub, et les tests échouent s'il manque. Une fois les changements enregistrés dans Git :

```
npm version patch
git push --follow-tags
```

La première commande augmente le numéro de version et crée le tag `vx.y.z`. GitHub Actions lance alors les tests, construit l'installateur et le publie. Les apps installées téléchargent la mise à jour au démarrage ou dans les 6 heures, puis proposent de l'installer d'un clic.

Pour construire l'installateur sur votre PC : `npm install` puis `npm run dist`, dans un dossier au chemin court (l'outil échoue au-delà de 260 caractères).

## Développement

- `npm start` : lancer l'app
- `npm test` : tests du cœur
- `npm run test:ui` : pilote la vraie app contre de faux serveurs
