# Contrat de l'équipe Night Road

Ce fichier fait foi pendant le chantier. Le chef d'équipe en est le garant : on ne le modifie pas
soi-même, pas plus que `src/core/` ni `src/main.ts`. Si une règle ou une interface te gêne, écris au
chef : il tranche et prévient les autres zones.

## Le jeu

Un jeu de conduite contemplatif dans l'esprit de slowroads.io : vue à la 3e personne, une route
infinie générée procéduralement, pas de score, pas de trafic. Ce qui le distingue :

- **la voiture** est une Honda Civic de 6e génération (EK, 1995–2000) en version 3 portes : un
  low-poly codé à la main, aucun fichier 3D importé ;
- **c'est la nuit** : les phares sont la principale source de lumière ;
- **les routes sont sinueuses et étroites** : des routes de col, avec épingles, enchaînements en S
  et dénivelé.

Conduite arcade et détendue, boîte automatique.

**Choix de la voiture** (`src/core/cars.ts`, `settings.car`) : Honda Civic Type R EK9, BMW M3 E36 et
Porsche 911 RWB (964). Ce sont des modèles de whega (Thingiverse, CC BY 4.0, crédit obligatoire)
convertis en GLB. Chaque voiture a son comportement, qui dépend de sa transmission (Civic = FF,
BMW = FR, Porsche = RR, champ `drivetrain`), et ses propres specs (`car.specs` change avec
`setModel`, `vtecRpm` vaut null hors Civic). L'ABS est toujours actif. La Civic low-poly codée reste le visuel de repli pendant le chargement ou en
cas d'échec. Servi sur f12.suns.red/nightroad/ (slug `nightroad`).

## Zones

| Zone | Fichiers | Livre |
|---|---|---|
| chef | `src/main.ts`, `src/core/**`, `index.html`, `vite.config.ts`, `tsconfig.json`, `package.json`, ce fichier | boucle, contrat, stubs |
| route | `src/world/**` | `createWorld` |
| voiture | `src/car/**`, `public/models/**`, `scripts/models/**` | `createCar`, `createChaseCamera`, les GLB des voitures |
| nuit | `src/night/**` | `createNight` |
| effets | `src/fx/**` | `createFx` (traces de pneus, fumée) |
| cockpit | `src/ui/**`, `src/audio/**`, `public/favicon.svg` | `createUi`, `createAudio` |

- Chaque zone possède aussi `tests/<zone>/` : tests unitaires `*.test.ts` lancés par `bun test`, hors
  du typecheck et du build. Bienvenus pour la logique pure (génération de route, boîte de vitesses…).
- On ne modifie que sa zone. Ajouter une dépendance npm, c'est toucher `package.json` : ça passe
  par le chef. Les addons de three (`three/addons/...`, post-traitement compris) sont déjà là.
- **Personne ne commite.** Le chef commite à la fin, zone par zone. Personne ne déploie.
- Le reste du dépôt F12 (`server/`, `home/`, `projects/win7`, `projects/penguinjump`, `unlisted/`…)
  est hors chantier : lecture seule.

## Interfaces

La source de vérité est `src/core/types.ts`. En résumé :

- `src/<zone>/index.ts` exporte la fabrique de la zone ; au départ c'est un re-export du stub de
  `src/core/stubs.ts`, que tu remplaces par ton implémentation.
- Conventions : Y vers le haut, mètres, secondes, radians. Repère local de la voiture : avant = -Z,
  droite = +X, origine au sol au milieu de l'empattement. `s` = distance le long de la route,
  `lateral` = décalage signé depuis l'axe, + à droite.
- Paramètres `out` : les fonctions appelées à chaque frame (`sample`, `project`, `groundAt`)
  remplissent un objet fourni au lieu d'allouer. Fabriques dans `src/core/util.ts`.
- `src/core/shared.ts` : uniforms partagés (`uTime`, `uHeadlightPos`, `uHeadlightDir`,
  `uHighBeam`), écrits par `main.ts` seulement, lisibles par tous les shaders. C'est par là que la
  route fait réagir catadioptres et marquage aux phares.
- `src/core/tune.ts` : panneau de réglage en direct, affiché avec `?tune` (curseurs lil-gui, bouton « Copier les
  valeurs » en JSON). Une zone y déclare ses constantes avec `registerTune('Voiture · Civic', PARAMS, { grip:
  [0.5, 3, 0.01] })` ; l'objet est modifié en place, donc le code relit ses constantes à chaque usage.
- `src/core/settings.ts` : réglages joueur (`quality`, `volume`, `muted`, `units`, `camera`, `hud`).
  L'UI les modifie via `settings.set()`, `main.ts` s'abonne et répercute sur les modules.

Ordre d'une frame (`main.ts`) : actions de l'input → `car.update` → `world.update(focus = voiture)`
→ uniforms partagés → `chase.update` → `night.update` → `audio.update` → `ui.update` → `night.render`.
`dt` est borné à 1/20 s. En pause, voiture et caméra sont figées mais le rendu continue.

## Règles transverses

- **Lumières** : seule la zone nuit crée des `THREE.Light`. Les autres zones font briller leurs
  objets avec des matériaux émissifs (optiques, feux, catadioptres).
- **Matériaux éclairés** : `MeshStandardMaterial` (rugosité élevée) ou `MeshLambertMaterial`, qui
  réagissent aux lumières et au brouillard. `flatShading` bienvenu pour le style low-poly.
  `MeshBasicMaterial` seulement pour ce qui ne doit pas être éclairé.
- **Brouillard** : la nuit pose `scene.fog`. Un `ShaderMaterial` maison doit le gérer (`fog: true`
  et les chunks de fog), sinon il flotte dans le noir.
- **Échelle** : route revêtue de 5 à 6 m (deux voies étroites), accotements de 0,5 à 1 m. La Civic
  fait environ 4,18 × 1,70 × 1,37 m, avec un empattement de 2,62 m.
- **Performance** : viser 60 i/s en 1080p sur un portable milieu de gamme en `medium`, et jouable sur
  mobile en `low`. Instancier tout ce qui se répète. Zéro allocation dans les chemins par frame.
  Libérer géométries et matériaux dans `dispose()`.
- **Direction artistique** : low-poly stylisé à la slowroads, aplats, peu de textures. Ciel nuit
  bleu-noir, lune froide, phares halogènes blanc chaud, feux arrière rouges, catadioptres blancs,
  orange et rouges. Rien de criard.
- **Projet F12** (voir `CONTRACT.md` à la racine) : chemins relatifs partout (`base: './'`), le seul
  lien absolu est « ← F12 » vers `/`. Clés `localStorage` préfixées `nightroad.`. `favicon.svg` à la
  racine de la sortie.

## Commandes

Dans `projects/nightroad/` (Bun, jamais npm) :

- `bun run dev` : serveur Vite. Plusieurs ouvriers en même temps : Vite prend le port libre suivant.
- `bun run check` : TypeScript sur tout le projet.
- `bun run build` : sortie dans `build/` (gitignorée).

Paramètres d'URL : `?seed=123` fixe la route ; `?stub=world,car,camera,night,ui,audio` force le stub
d'une zone (pratique quand le module d'un voisin est cassé en cours de chantier). En dev,
`globalThis.nightroad` expose `scene`, `camera`, `renderer`, `car`, `world`, `chase`, `night`, `ui`,
`audio`, `settings` et `shared` dans la console.

## Critère de fin, pour chaque zone

1. `bun run check` et `bun run build` passent.
2. `src/<zone>/index.ts` n'exporte plus le stub, et le jeu tourne avec les modules réels de toutes
   les zones déjà livrées.
3. Rien n'a été modifié hors de ta zone.
4. Compte rendu au chef : ce qui est fait, ce qui reste, les réglages à surveiller.
