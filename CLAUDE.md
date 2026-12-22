# CLAUDE.md : règles du projet « Relevé photo sur plans »

La conception complète est dans **`docs/CONCEPTION.md`**. Lis-la avant toute proposition importante.
Ce fichier n'en est que le résumé opérationnel.

## Utilisateur et langue

- Répondre **en français**, avec un vocabulaire technique précis. Préférer la rigueur à la fluidité.
- Marquer toute incertitude par **[À VÉRIFIER]**.
- L'utilisateur est ingénieur **CVC** en BET fluides, **pas développeur** : expliquer pas à pas
  les étapes techniques (Git, installation, test, déploiement) et ce que chaque commande fait.
- Ne **jamais** remettre en cause une décision de `docs/CONCEPTION.md` §A.4 sans le signaler explicitement.

## Architecture (décisions figées, voir CONCEPTION §A.4)

- **Une seule base de code : PWA** en TypeScript avec **React** (validé le 04/11/2026).
  Installée depuis Chrome (Android) et Chrome ou Edge (PC Windows), **sans droits administrateur ni store**.
- **Hors ligne obligatoire** : Service Worker (cache de l'appli) + IndexedDB (données locales).
  Demander `navigator.storage.persist()`.
- **Stockage définitif = serveur réseau partagé uniquement**, écrit depuis le PC par la File System Access API.
- **SharePoint = transit seulement** (bibliothèque « Transit », un sous-dossier par projet, purge après collecte).
  Les plans et repères y ont une copie de travail pendant le projet (**option A**, décidée le 04/11/2026).
- Le stockage est une **interface interchangeable** : dossier local, paquet `.zip`, SharePoint transit.
  Les lots 1 à 4 ne doivent dépendre ni de SharePoint ni de la DSI.
- Authentification future : MSAL.js, Entra ID, SPA (code d'autorisation + PKCE), permission `Sites.Selected`.
- **Interdits** : serveur applicatif, base de données externe, service cloud tiers (Firebase, Supabase…).
- Replis possibles seulement si nécessaire : Capacitor (Android), Tauri (Windows sans admin).

## Modèle de données (CONCEPTION §A.5)

- Projet → Plan → Local → Repère → Prise de vue ; Campagne/visite regroupe les prises de vue d'une journée.
- Coordonnées des repères **relatives (0 à 1)** à la page du plan, jamais en pixels.
- Identifiants **UUID générés sur l'appareil**. Le numéro lisible (`P012`) n'est qu'un libellé réattribuable.
- **Un petit fichier JSON par élément** dans `_data/` (`_data/reperes/{uuid}.json`, `_data/photos/{uuid}.json`…).
- Un repère est fixe et accumule des prises de vue datées. **Un repère peut contenir plusieurs photos**,
  y compris le même jour (rang `_01`, `_02`… en fin de nom).
- **Un espace isolé par projet**, dans une seule application.
- Codes de niveau : `SS1`, `SS2`… (sous-sols toujours numérotés, même s'il n'y en a qu'un), `ES` (entresol),
  `RDC`, `R+1`, `R+2`…, `TT` (toiture), ou code libre d'un niveau intermédiaire (`R+4-MEZZANINE` : lettres,
  chiffres, `+`, `-`, jamais `_` ni `.`). L'ordre des niveaux est enregistré (`ordre`) et modifiable.
- Un carnet de plans multi-pages est découpé à l'import : une page = le plan d'un niveau.
- Locaux : `_data/locaux/{uuid}.json`, rattachés à un plan, **nom unique sur le plan** (le numéro n'est plus affiché ni
  utilisé dans les noms depuis le 18/11/2026). Voir CONCEPTION §A.6 ter.
- Repères `_data/reperes/`, photos `_data/photos/`, miniatures `_data/miniatures/`, panier `01_PHOTOS/_A-CLASSER/`.
  Le chemin d'une photo se déduit de son repère, de son local, de son niveau et de sa date (`cheminAttendu`) :
  après toute modification, `rangerPhotos` remet les fichiers en place. Voir CONCEPTION §A.6 quater.
- Nom des plans : `{Projet}_{Niveau}.pdf` (sans indice ni lot ; l'indice est dans `_data/`).
- Dossiers de niveau sous `01_PHOTOS/` préfixés d'un numéro d'ordre (`00_SS1`, `01_RDC`, `02_R+1`…), pour
  le tri dans l'Explorateur ; partout ailleurs, le code seul. Voir CONCEPTION §A.6 bis.

## Arborescence sur le serveur partagé (CONCEPTION §A.6)

```
2026-XXX_NomProjet/
├── 00_PLANS/       XXX_R+1.pdf
├── 01_PHOTOS/{NN}_{Niveau}/{Niveau}.{NomLocal}/XXX_{Niveau}.{NomLocal}_P001_AAAA-MM-JJ_01.jpg
│   (hors local : {Niveau}.Hors-local/XXX_{Niveau}_P001_AAAA-MM-JJ_01.jpg)
├── 02_EXPORTS/
└── _data/
```

Les noms triés alphabétiquement doivent donner l'ordre chronologique par repère. Tout doit rester lisible sans l'appli.

## Priorités fonctionnelles

- Usages : **relevé d'existant, audit et suivi de chantier**.
- Terrain : **2 appuis maximum par photo**. Appui long sur le plan = nouveau repère (rattaché au local le plus proche,
  modifiable dans la visée) + appareil photo.
- **Bouton Retour du téléphone** : ne jamais faire quitter l'appli ; il ferme le dernier calque ouvert (`src/ui/retour.ts`,
  `useRetour(actif, fermer, niveau)`). Tout nouvel écran, fiche ou mode doit s'y inscrire.
- Alléger les boutons : pas de bouton Enregistrer ni Fermer quand le Retour ou la sortie du champ suffisent.
- Photos compressées vers 1 à 1,5 Mo, **métadonnées EXIF conservées**.
- Recherche par local (« chaufferie », « TGBT »).
- Pas de filtres par lot technique (CFO, CVC…) : jugés inutiles.

## Plan de réalisation (CONCEPTION §A.8)

Lot 0 Cadrage → 1 Socle → 2 Plans et locaux → 3 Terrain → 4 Synchro zip (1re version utilisable)
→ 5 SharePoint transit → 6 Suivi dans le temps → 7 Exports.

## Sécurité et données

- **Ne jamais committer** de plans clients, de photos réelles, de mots de passe, de jetons ni d'identifiants
  (tenant, client ID…). Les PDF de test réels restent hors du dépôt. Seuls des plans fictifs sont autorisés.
- RGPD : l'appli ne doit pas inciter à photographier des personnes identifiables.

## Code et commandes

- `src/domaine/` : règles pures (codes de niveau, nommage, types) ; `src/stockage/` : interface `Stockage`
  et ses implémentations ; `src/projet/` : logique d'un projet (`EspaceProjet`) ; `src/pdf/` : pdf.js et pdf-lib ;
  `src/ui/` : écrans React ; `src/ui/plan/` : visionneuse de plans (`MoteurVue` : zoom, tuiles, gestes)
  et écran plan (détection, fiche local). Détection des locaux : `src/domaine/locaux.ts` ; recherche :
  `src/domaine/recherche.ts`. Photos : `src/photo/` (compression, EXIF, caméra) et `src/ui/photo/`
  (visée, miniatures, visionneuse) ; panneaux terrain : `src/ui/plan/PanneauxTerrain.tsx`.
  Vidéos : `src/photo/enregistrement.ts` (MediaRecorder) ; annotations dessinées : règles et dessin
  SVG `src/domaine/annotations.ts`, copie annotée `src/photo/annotation.ts`, éditeur `src/ui/photo/EditeurAnnotations.tsx`.
  Fichiers rangés à côté d'une photo (`_annote.jpg`, anciennes notes `_note.wav`) : CONCEPTION §A.6 octies.
  Suivi dans le temps (lot 6) : calque dans la visée (`CameraTerrain`, prop `reference`), comparaison avant / après
  et frise `src/ui/photo/ComparaisonPhotos.tsx`, direction de prise de vue `Repere.visee` (cône sur le plan) ; calque et
  avant / après seulement sur les **repères de suivi** (`Repere.suivi`).
  **Tags et notes vocales retirés le 09/12/2026** (CONCEPTION §A.6 quattuordecies) : données existantes conservées,
  plus affichées. Commentaire : « 📝 Note » au clavier, ou dictée « 🎙 Dicter » (`src/ui/photo/Dictee.tsx`,
  `src/photo/transcription.ts` : service vocal de Chrome, **avec accord de l'utilisateur** : écart à §A.4 signalé) et
  correcteur des sigles du métier (« cé té a » → CTA) : `src/domaine/dictee.ts` (catalogue `src/domaine/tags.ts`).
  Visée : outils en bas à droite, dernier mode (lampe, flash, ×0,5) mémorisé, miniature → mosaïque des dernières photos.
  Plan : aperçu gardé sur l'appareil (`lireApercuPlan`), affiché avant le rendu net.
  Rotation des photos (CONCEPTION §A.6 quindecies) : automatique en paysage (`devicemotion`), ↺ / ↻ dans la
  visionneuse (`tournerPhoto`, `remplacerImage`, `tournerAnnotations`) ; mosaïque zoomable (− / +, Ctrl + molette).
  Copie des photos d'une visite dans la galerie du téléphone (téléchargements, téléphone seulement) : bouton 📲 de
  l'écran du projet, `src/ui/photo/CopieGalerie.tsx` (CONCEPTION §A.6 sexdecies, action volontaire).
  Rapport de visite PDF (lot 7, PC seulement, CONCEPTION §A.6 septendecies) : règles `src/domaine/rapport.ts`,
  fabrication `src/export/rapportVisite.ts` (pdf.js + pdf-lib), écran `src/ui/RapportVisite.tsx`, rangé dans 02_EXPORTS.
  Glisser-déposer des fichiers (PC, CONCEPTION §A.6 octodecies) : `src/ui/ZoneDepot.tsx`, sur l'accueil (paquet .zip,
  dossier de projet), l'import des plans, les échanges, les réglages SharePoint, la fiche d'un local ou d'un repère
  (photos ajoutées après coup) et le panier.
  Visionneuse sur PC : zoom à la molette, détails dans un bandeau à gauche, touche Suppr (confirmation, Entrée). Plan : étiquettes des
  locaux qui ont des photos en rouge.
  Détection des locaux : zones exclues (cartouche, légende) et style de référence des étiquettes (police, taille, casse).
  Détection d'après un exemple : encadré tracé sur le plan (`src/ui/plan/CadreSelection.tsx`, `styleDansCadre`) ;
  suppression multiple et annulation des locaux (`supprimerLocaux`, `restaurerLocaux`).
  Synchronisation (lot 4) : règles de fusion `src/domaine/fusion.ts` (pures, testées), paquet .zip
  `src/projet/paquet.ts` (fflate, écriture en continu ; lecture d'après le répertoire central du zip), écran `src/ui/Echanges.tsx`, import partagé
  `src/projet/importPaquet.ts`. Transit SharePoint (lot 5) : `src/transit/` (réglages, connexion MSAL, client
  Graph `TransitGraph`, protocole), écrans `src/ui/ReglagesTransit.tsx` et `src/ui/TransitProjet.tsx`.
  Note à la DSI : `docs/NOTE_DSI.md`.
  Regroupement des photos du panier (CONCEPTION §A.6 nonies) : règles `src/domaine/regroupement.ts`, reconnaissance
  visuelle sur l'appareil `src/photo/reconnaissance.ts` (MediaPipe, modèle `public/reconnaissance/`, moteur recopié par
  `vite.config.ts`), vue « Par groupes » `src/ui/photo/RegroupementPanier.tsx`. GPS de l'EXIF : `lirePositionGps`.
- Toute écriture dans le dossier projet passe par `EspaceProjet` et l'interface `Stockage`, jamais directement.
- `npm test` : tests unitaires. `npm run build && npm run build:test && npm run test:e2e` : parcours complet
  dans Chromium (dont `terrain-lot3.mjs` : 300 photos en mode avion, fausse caméra ; `NB_PHOTOS` pour réduire).
  `synchro-lot4.mjs` : aller-retour PC ↔ téléphone par paquets (`NB_SYNCHRO` photos), puis rapport de visite PDF
  (`RAPPORT_PDF=chemin` pour garder le PDF produit) et glisser-déposer (paquet .zip, photos sur un local).
  `transit-lot5.mjs` : échanges par le transit, contre une imitation de Microsoft Graph (`tests/e2e/outils.mjs`).
  `suivi-lot6.mjs` : calque, avant / après, direction (même cadrage à 2 dates).
  `regroupement-panier.mjs` : regroupement et rattachement des photos importées.
  `ergonomie.mjs` : pincement sur des étiquettes, ligne de niveau cliquable, dictée corrigée, visionneuse (zoom à deux
  doigts, glisser vers le haut pour les détails, vers le bas pour supprimer avec « Annuler »).
  `locaux-exemple.mjs` : niveau lu dans le titre, détection d'après un encadré, suppression et annulation.
  `stockage-telephone.mjs` : import par-dessus un dossier incomplet, suppression depuis « Stockage du téléphone »
  (`src/ui/StockageAppareil.tsx`).
  `camera-mosaique.mjs` : lampe, grand angle, photo figée et contrôle de netteté (`src/photo/nettete.ts`), mosaïque
  plein écran des photos (`src/ui/photo/MosaiquePhotos.tsx`), mode « local » de l'appui long (`creerLocalAuto`).
  `tests/e2e/plans-reels.mjs` : essai sur un vrai carnet fourni à part (variable `PLANS`).
- Les vrais plans de test se rangent dans le dossier de travail temporaire, jamais dans le dépôt.
- Les réglages SharePoint (tenant ID, client ID, site) se saisissent dans l'appli et restent sur l'appareil :
  **jamais** dans le code, les tests ni la documentation.
- **Le dépôt est public** (10/11/2026) : rien de confidentiel dans le code, les tests, les messages de commit ni la
  documentation (aucun nom de client, de projet réel ou de collègue). L'appli est publiée sur GitHub Pages à chaque
  fusion dans `main` (`.github/workflows/publication-pages.yml`).

## Conventions de travail

- Travailler sur une branche ; fusion dans `main` par pull request relue par l'utilisateur.
- Messages de commit en français, clairs et descriptifs.
- Tenir `docs/CONCEPTION.md` à jour quand une décision est prise ou qu'un point ouvert (§A.9) est tranché.
