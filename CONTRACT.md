# Contrat de la restructuration F12 (déc. 2026)

Ce fichier fait foi pendant le chantier. Le chef d'équipe en est le garant : on ne le modifie pas
soi-même. Si une règle te gêne, demande au chef. Il tranche et prévient les autres.

## But

f12.suns.red devient un répertoire de créations. La racine est un accueil qui liste les projets
publics. Chaque projet a son URL. Les pages secrètes restent sous /unlisted. Un seul serveur
.NET sert tout le domaine et peut porter des contrôleurs d'API, un par projet qui en a besoin.

```
/                       accueil (home/)
/assets/…               fichiers de l'accueil
/favicon.svg, /robots.txt   fichiers de l'accueil
/<slug>                 301 → /<slug>/
/<slug>/…               projet public : fichiers de sites/<slug>/
/api/projects           GET : liste publique des projets (JSON, voir plus bas)
/api/<slug>/…           API propre à un projet (aucune pour l'instant)
/unlisted               invite « Identifiant de page » (inchangé)
/unlisted/<id>/…        page secrète (inchangé, verrou compris)
```

Slugs : `^[a-z0-9][a-z0-9-]{0,31}$`. Réservés : `api`, `unlisted`, `assets`, `projects` (ce dernier
entrerait en conflit avec `/api/projects`).

## Dépôt (E:\Dev\F12, branche `restructure`)

```
CONTRACT.md          ce fichier (chef)
projects.json        manifeste (chef)
server/              serveur .NET 10, ex f12-unlisted       → ouvrier « serveur »
deploy.example.ps1   déploiement piloté par projects.json   → ouvrier « serveur »
DEPLOYMENT.md        doc de prod, LOCALE (gitignorée)       → ouvrier « serveur »
videos.ps1           outil des pages vidéo unlisted         → ouvrier « serveur »
home/                accueil, statique, sans build          → ouvrier « accueil »
projects/win7/       app SvelteKit (bureau Win7)            → ouvrier « win7 »
projects/penguinjump/  jeu Banquise, statique, sans build   → ouvrier « accueil »
projects/nightroad/  jeu Night Road, Vite + TS + three.js  → équipe nightroad (voir son CONTRACT.md)
unlisted/<id>/       pages secrètes, GITIGNORÉ, seule copie hors prod : ne rien supprimer
```

- **Personne ne commite.** Le chef commite à la fin, zone par zone.
- **Personne ne touche à la prod** (pas de deploy réel).
- On ne modifie que sa zone. Pour un besoin hors zone, on passe par le chef.
- `E:\Dev\f12-unlisted` et `E:\Dev\banquise` sont les anciennes sources : lecture seule.

## projects.json

```jsonc
{
  "projects": [
    {
      "slug": "win7",                       // URL /win7/, dossier sites/win7/
      "title": "Win7",                      // titre affiché
      "description": { "fr": "…", "en": "…" },
      "date": "2026-03-04",                 // AAAA-MM-JJ, date de création du projet
      "spa": true,                          // true : chemin inconnu sous /<slug>/ → sites/<slug>/index.html
      "build": {
        "cwd": "projects/win7",             // optionnel : dossier (relatif au dépôt) où lancer command
        "command": "bun run build",         // optionnel : commande de build
        "output": "projects/win7/build",    // dossier (relatif au dépôt) copié dans sites/<slug>/
        "include": ["index.html", "css"]    // optionnel : entrées de output à copier ; défaut = tout
      }
    }
  ]
}
```

L'ordre du tableau est l'ordre d'affichage sur l'accueil.

`GET /api/projects` renvoie `200 application/json` avec un tableau, dans l'ordre du manifeste :

```json
[
  { "slug": "win7", "title": "Win7", "description": { "fr": "…", "en": "…" },
    "date": "2026-03-04", "url": "/win7/" }
]
```

Les champs `spa` et `build` ne sortent jamais par l'API.

## Règles pour chaque projet public

- Il fonctionne servi sous `/<slug>/` : chemins relatifs, ou base path (`kit.paths.base` en SvelteKit).
  Aucun lien absolu vers la racine du domaine, sauf exprès (par exemple un lien « retour » vers `/`).
- Sa sortie publiée contient un `favicon.svg` à sa racine, et son HTML le référence.
- Toutes les pages partagent maintenant l'origine f12.suns.red. Les clés `localStorage`,
  `sessionStorage` et les noms de cookies sont donc préfixés par le slug (`win7.theme`). Deux
  exceptions : `banquise.balance` est gardé tel quel pour conserver le solde de l'ancienne page
  secrète, et les clés `sessionStorage` que SvelteKit écrit lui-même (`sveltekit:snapshot`,
  `sveltekit:scroll`) ne peuvent pas être préfixées.

## Développement local

`deploy.ps1 -Stage` construit et assemble l'arborescence de prod dans `out/`, sans `unlisted/`.
Le serveur se lance avec la racine `out/` et la racine unlisted `unlisted/` du dépôt, en
http://127.0.0.1:5310.
