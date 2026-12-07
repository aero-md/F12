# Night Road

Un jeu de conduite contemplatif dans l'esprit de slowroads.io. Vue à la 3e personne, de nuit, sur
une route de col infinie, sinueuse et étroite, générée procéduralement. Pas de score, pas de trafic :
on roule, avec pour seule lumière les phares, la lune et les catadioptres.

Trois voitures au choix dans les réglages : Honda Civic Type R EK9, BMW M3 E36 et Porsche 911 RWB
(964). Le choix est cosmétique pour l'instant (voir « Plus tard »).

## Dans F12

Slug `nightroad`, servi sous **https://f12.suns.red/nightroad/**. Comme pour les autres projets,
l'accueil le liste à partir de `projects.json`.

- **Build** : `bun run build` dans ce dossier, sortie dans `build/` (gitignorée), copiée telle quelle
  par `deploy.example.ps1` (champ `build` de `projects.json`).
- **Chemins relatifs partout** (`base: './'`), y compris les GLB, chargés depuis `document.baseURI`.
  Seul lien absolu : « ← F12 » vers `/` dans le menu pause.
- **Stockage** : une seule clé, `nightroad.settings`.

## Commandes

Bun seulement, jamais npm.

| Commande | Effet |
|---|---|
| `bun install` | dépendances (three, vite, typescript) |
| `bun run dev` | serveur de dev Vite |
| `bun run check` | TypeScript sur tout le projet |
| `bun test` | tests unitaires (`tests/<zone>/`) |
| `bun run build` | sortie de prod dans `build/` |
| `bun scripts/models/build.ts civic=<dossier> bmw=<dossier> porsche=<dossier>` | régénère `public/models/*.glb` à partir des STL d'origine, extraits hors du dépôt |

Paramètres d'URL : `?seed=123` fixe la route (la graine est affichée dans le menu pause, avec un
bouton pour copier le lien) ; `?fps` affiche les i/s ; `?stub=world,car,camera,night,ui,audio`
remplace une zone par son implémentation minimale. En dev, la console expose
`globalThis.nightroad` (scène, voiture, monde, réglages…).

## Jouer

| Action | Clavier | Manette |
|---|---|---|
| Accélérer / freiner (maintenu à l'arrêt : marche arrière) | ↑ ↓ ou Z S / W S | RT / LT |
| Braquer | ← → ou Q D / A D | stick gauche |
| Frein à main | Espace | A |
| Codes / pleins phares | H | Y |
| Caméra poursuite / pare-chocs | C | B |
| Replacer la voiture sur la route | R | X |
| Pause, réglages, nouvelle route, crédits | Échap ou P | Start |

Sur mobile, des commandes tactiles apparaissent : barre de braquage et pédales.

## Architecture

Le contrat entre les modules est dans `src/core/types.ts`, et les règles transverses (lumières,
matériaux, perf, conventions de repère) dans `CONTRACT.md`. `src/main.ts` tient la boucle et câble
les modules.

| Dossier | Rôle |
|---|---|
| `src/core/` | contrat, réglages, catalogue des voitures (`cars.ts`), uniforms partagés, stubs |
| `src/world/` | tracé en clothoïdes, terrain, décor instancié, catadioptres rétroréfléchissants, streaming |
| `src/car/` | modèles (low-poly codée en repli, GLB), physique arcade, boîte auto 4 rapports, caméra |
| `src/night/` | ciel, brouillard, phares, feux, bloom, préréglages de qualité |
| `src/ui/` | entrées clavier, manette et tactile, HUD, accueil, menu pause, réglages, crédits |
| `src/audio/` | moteur 4 cylindres synthétisé (AudioWorklet), pneus, vent, ambiance |
| `scripts/models/` | conversion STL → GLB (simplification, roues séparées, couleurs, optiques) |
| `tests/` | `bun test`, un sous-dossier par zone |

## Crédits

Modèles 3D de **whega**, sous licence CC BY 4.0. Ils ont été convertis en GLB, simplifiés et mis en
couleur pour Night Road. Le détail est dans `public/models/CREDITS.md` et dans le menu pause.

- Honda Civic Type R (EK9) : https://www.thingiverse.com/thing:5101050
- BMW M3 E36 : https://www.thingiverse.com/thing:5087425
- RWB Porsche 911 (964) Turbo : https://www.thingiverse.com/thing:5148987

## Plus tard

- **Comportement par voiture** : la Civic en traction (FF), la BMW en propulsion (FR), la Porsche
  en propulsion moteur arrière (RR). Le champ `drivetrain` de `src/core/cars.ts` est déjà là.
- Specs par voiture : régime, rapports, son moteur. Le HUD affiche « VTEC » et le son reste celui du
  B16 Honda pour les trois.
- Gabarit de collision par voiture : il reste celui de la Civic. La BMW (4,43 m) peut entrer
  d'une trentaine de centimètres dans un mur par l'arrière, la Porsche par son aileron.
- Le cul-de-sac au départ n'est qu'un décor : en reculant, on monte sur le talus.
