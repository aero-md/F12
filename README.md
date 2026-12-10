# F12

Répertoire de créations servi sur **f12.suns.red**. La racine affiche un accueil qui liste les
projets publics, et chaque projet a son URL. Les pages secrètes vivent sous `/unlisted/<id>/` et
n'apparaissent nulle part. Un seul serveur .NET sert tout le domaine.

| URL | Contenu | Source |
|---|---|---|
| `/` | accueil | `home/` |
| `/win7/` | bureau Windows 7 Aero (SvelteKit) | `projects/win7/` |
| `/penguinjump/` | Banquise, mini-jeu du pingouin | `projects/penguinjump/` |
| `/nightroad/` | Night Road, conduite de nuit sur une route de col infinie (three.js) | repo [`aero-md/nightroad`](https://github.com/aero-md/nightroad), cloné dans `../nightroad` |
| `/api/projects` | liste publique des projets | `server/` |
| `/api/<slug>/…` | API propre à un projet (aucune pour l'instant) | `server/Projects/<Slug>/` |
| `/unlisted/<id>/` | pages secrètes, le nom du dossier est le mot de passe | `unlisted/` (gitignoré) |

## Où lire quoi

- `CONTRACT.md` : règles communes (URL, slugs réservés, format du manifeste, stockage préfixé).
- `projects.json` : le manifeste. Il pilote le routage, l'accueil et le déploiement.
- `server/README.md` : le serveur, la convention des API, le verrou de `/unlisted`.
- `DEPLOYMENT.md` : déploiement en prod. **Local et gitignoré**, parce qu'il décrit l'infra.
- `projects/<slug>/README.md` : chaque projet.

## Ajouter un projet public

1. Créer `projects/<slug>/`. Le projet doit marcher servi sous `/<slug>/` et avoir un `favicon.svg`
   à la racine de sa sortie.
2. Ajouter son entrée dans `projects.json`, et sa miniature dans `home/assets/thumbs/<slug>.webp`
   (720×450 ; sans elle, l'accueil encadre le favicon).
3. `.\deploy.ps1 -ContentOnly` (ou `-Stage` pour essayer en local d'abord).

**Attention : `unlisted/` n'est ni dans git ni sauvegardé ailleurs.** Ce dossier local est la
seule source des pages secrètes, la prod n'en a qu'une copie.
