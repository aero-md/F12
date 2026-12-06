# F12

Un bureau web qui pastiche Windows, avec deux thèmes commutables :

- **Rétro** — Windows 95
- **Aero** — Windows 7, c'est la cible de fidélité visuelle

Chaque « programme » s'ouvre dans une vraie fenêtre déplaçable, avec barre des tâches, menu
démarrer et zone de notification.

## Contenu

| Programme | État |
|---|---|
| Diagrammes mécaniques — train épicycloïdal hybride + jauge IS300h | La pièce maîtresse |
| Convertisseurs carburant (MPG ↔ L/100 km, € ↔ $, coût au trajet) | Fonctionnel |
| Conversion d'images (PNG → ICO) | Fonctionnel |
| Test de personnalité Pokémon | Fonctionnel |
| Panneau de configuration / Personnalisation | Thème + fond d'écran |
| Jeu de la vie, Démineur, Tetris | Placeholders |

## Stack

SvelteKit + Svelte 5 (runes), TypeScript strict, **Bun**, `adapter-static` en SPA pure —
aucun backend. Déployé en fichiers statiques.

## Développement

```sh
bun install
bun run dev          # serveur de dev
bun run check        # svelte-check — doit rester à 0 erreur / 0 warning
bun run build        # build de prod dans build/
bun run preview      # prévisualise le build
```

## Déploiement

```sh
./deploy.ps1         # build + tar + scp + extraction sur le serveur
./deploy.ps1 -SkipBuild
```

Architecture complète : **`DEPLOYMENT.md`** (local, hors dépôt).

## Documentation du projet

| Fichier | Contenu |
|---|---|
| `STATUS.md` | État fonctionnel par thème et par plateforme, journal des sessions |
| `PLAN.md` | Plan d'exécution, tâches numérotées (`P3.1`…) et leur avancement |
| `TECH_REVIEW.md` | Revue technique : caveats numérotés (`§1`…`§25`), avec ce qui est corrigé |
| `ICONS.md` | Système d'icônes, provenance des icônes Win7, régénération |
| `EPICYCLOIDAL.md` | La géométrie derrière le diagramme d'engrenages |
| `docs/win7ref.css` | CSS de référence Aero (lecture seule, non importé) |

## Points d'architecture

- **`src/lib/stores/programs.ts`** est le registre : un programme = une entrée, avec son icône,
  sa clé de titre, le comportement de sa fenêtre et son `load: () => import(...)`. C'est la
  seule chose à éditer pour en ajouter un.
- **`src/lib/stores/windows.svelte.ts`** ne porte que l'état mutable des fenêtres, avec un
  `status` unique (`closed` / `minimized` / `open` / `maximized`) et une seule fonction de
  transition.
- Les thèmes sont pilotés par un seul attribut `data-theme` sur `<html>` ; toutes les valeurs
  vivent dans `src/lib/assets/theme-vars.css`.
