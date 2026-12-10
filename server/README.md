# Serveur F12

Un seul serveur .NET 10 sert tout **f12.suns.red** : l'accueil, les projets publics, leurs API et
les pages non listées. Il remplace l'ancien site statique et l'ancien service `f12-unlisted`.
Les règles d'URL et le format du manifeste sont dans [`CONTRACT.md`](../CONTRACT.md). Le
déploiement en prod est décrit dans `DEPLOYMENT.md`, local et gitignoré.

```
f12.suns.red ─► reverse proxy ─► serveur F12 (boucle locale uniquement)
                                                             ├─ home/            accueil
                                                             ├─ sites/<slug>/    projets publics
                                                             ├─ projects.json    manifeste
                                                             └─ unlisted/<id>/   pages non listées
```

## Fichiers

```
server/
  Program.cs                 démarrage : options, services, pipeline
  F12Options.cs              section de config « F12 » et chemins calculés (SitePaths)
  Sites/SiteRouter.cs        aiguillage de tout le domaine
  Sites/ProjectCatalog.cs    lecture et relecture de projects.json
  Sites/StaticFiles.cs       SafePath (sécurité des chemins) et FileSender (envoi, cache)
  Unlisted/UnlistedEndpoint.cs  /unlisted : invite, formulaire, pages
  Unlisted/Guard.cs          verrou anti-bruteforce et empreinte du client
  Unlisted/UnlistedPages.cs  recherche d'une page par identifiant
  Api/ProjectsController.cs  GET /api/projects
  Projects/<Slug>/           API d'un projet
  Projects/Monopepsi/        jeu de plateau en ligne : règles (Game), salons (Room), hub SignalR
  f12.service                unité systemd
  appsettings.json           réglages (port, racines, verrou)
  tests/                     tests xUnit (projet séparé, ni compilé ni publié avec le serveur)
```

Le binaire publié s'appelle `f12` (`AssemblyName`). Il n'écoute que sur la boucle locale (port dans `appsettings.json`).

## Routage

Tout passe d'abord par `SiteRouter`. Seul `/api/…` continue vers le routage ASP.NET. Les
comparaisons sont **sensibles à la casse** (`/Win7/` → 404), comme l'était l'ancien site.

| Chemin | Réponse |
|---|---|
| `/unlisted…` | `UnlistedEndpoint`, inchangé depuis f12-unlisted (voir plus bas) |
| `/api`, `/api/…` | contrôleurs. Un chemin inconnu donne un 404 JSON (`application/problem+json`) |
| `/` | `home/index.html` |
| `/assets/…` | `home/assets/…` |
| `/<fichier.ext>` | `home/<fichier.ext>` : `favicon.svg`, `robots.txt`… Un slug n'a jamais de point, donc pas de conflit |
| `/<slug>` | 301 vers `/<slug>/` (la query string est gardée) |
| `/<slug>/…` | `sites/<slug>/…`. Un dossier sans slash final donne un 301 vers `dossier/`. Si le projet a `spa: true`, un chemin inconnu sert son `index.html` ; sinon 404 |
| tout le reste | 404 `text/plain` |

Un slug n'est servi que s'il est dans le manifeste, conforme à `^[a-z0-9][a-z0-9-]{0,31}$` et
non réservé (`api`, `unlisted`, `assets`, `projects`). Un dossier présent dans `sites/` sans entrée dans le
manifeste n'est pas servi. Hors `/api`, seuls GET et HEAD sont acceptés (sinon 405).

### En-têtes de l'accueil et des projets

- `/<slug>/_app/immutable/*` : `Cache-Control: public, max-age=31536000, immutable` (fichiers à
  hash de SvelteKit). Le fallback SPA n'en profite jamais : il sert toujours `index.html` en
  revalidation.
- Tout le reste : `Cache-Control: no-cache`, avec `ETag` et `Last-Modified`. Les requêtes
  conditionnelles reçoivent un 304.
- `X-Content-Type-Options: nosniff`, `Range` accepté (206), pas d'en-tête `Server`.
- Types texte avec `charset=utf-8`, comme le faisait l'ancien site.
- **Pas de Content-Security-Policy** : l'accueil et win7 ont un script inline dans `<head>`, et
  SvelteKit en ajoute un pour démarrer.

La compression (gzip, zstd) est faite par le reverse proxy, pas par le serveur.

### Sécurité des chemins

`SafePath.Resolve` reprend l'ancien `Pages.Resolve` de f12-unlisted, et sert pour l'accueil, les
projets et les pages non listées. Il refuse :

- un segment vide ou qui commence par un point (fichiers cachés, `..`) ;
- un antislash ou un caractère nul ;
- un chemin qui, une fois résolu, sort du dossier racine ;
- un dossier (seuls les fichiers sont servis ; un chemin en `/` désigne son `index.html`).

## Configuration

Section `F12` de `appsettings.json`, surchargeable en ligne de commande (`--F12:Root=…`) ou par
variable d'environnement (`F12__Root=…`).

| Clé | Défaut | Rôle |
|---|---|---|
| `Root` | dossier de prod | contient `home/`, `sites/` et `projects.json` |
| `SitesRoot` | `<Root>/sites` | dossier des projets publics construits |
| `UnlistedRoot` | `<Root>/unlisted` | dossier des pages non listées |
| `MaxRequestBodySize` | `65536` | corps de requête maximal, en octets, pour les API. Le formulaire de `/unlisted` reste limité à 4 Kio |
| `Lock:*` | voir « Verrouillage » | verrou de `/unlisted` |

### Relecture du manifeste

`ProjectCatalog` relit `projects.json` dès que sa date ou sa taille change (un `stat` par requête
de projet). Ajouter un projet ou modifier un titre ne demande donc pas de redémarrage :
`deploy.ps1 -ContentOnly` suffit. Le script de déploiement force la date du fichier après
l'extraction (`touch`), parce que `tar` garde celle du PC.

Un manifeste illisible laisse en place la dernière version valide (erreur dans le journal). Une
entrée invalide (slug non conforme, réservé ou en double) est ignorée avec un avertissement.
Un projet `"listed": false` est servi normalement mais absent de `/api/projects`, donc de l'accueil.

`/api/projects` ne renvoie que `slug`, `title`, `description`, `date` et `url`, jamais `spa` ni
`build`.

## Contrôleurs d'API

Convention : **un dossier par projet**, `server/Projects/<Slug>/`, avec des contrôleurs ASP.NET
dont la route commence par `api/<slug>`. `Api/` est réservé aux API du serveur lui-même
(`/api/projects`).

```csharp
// server/Projects/PenguinJump/ScoresController.cs
namespace F12.Projects.PenguinJump;

[ApiController]
[Route("api/penguinjump/scores")]          // toujours api/<slug>/…, slug exact du manifeste
public sealed class ScoresController : ControllerBase
{
    [HttpGet]
    public IActionResult Get() => Ok(new { best = 0 });
}
```

Règles :

- **Préfixe `api/<slug>`**, avec le slug exact du manifeste. `SiteRouter` n'envoie au routage
  ASP.NET que les chemins qui commencent par `/api/` en minuscules. Au-delà de ce préfixe, le
  routage ASP.NET ignore la casse (`/api/PenguinJump/…` atteint le même contrôleur).
- Un projet de slug `projects` ne pourrait pas avoir d'API : `/api/projects` est déjà pris.
- Les services propres au projet s'enregistrent dans `Program.cs`, regroupés par projet. Si
  ça grossit, une méthode d'extension `AddPenguinJump()` dans le dossier du projet.
- Réponses en JSON. Les erreurs passent par `Problem(...)` ou `NotFound()`, comme le 404 des
  routes inconnues. `[ApiController]` valide déjà les modèles.
- Corps de requête plafonné par `F12:MaxRequestBodySize`.
- **Disque en lecture seule** : le service tourne en lecture seule (voir `f12.service`).
  Une API qui doit écrire demande une décision (base PostgreSQL, ou `StateDirectory=` dans
  `f12.service`).
- Chaque API a ses tests dans `server/tests/`.

On n'en crée pas sans besoin réel. Monopepsi est le premier projet à en avoir une : un hub SignalR
sur `/api/monopepsi/hub`, sans contrôleur. Ses parties vivent en mémoire, donc un redémarrage du
service les efface. Le serveur n'y connaît que des identifiants : les noms et les textes du jeu
restent dans le repo (privé) du front.

## Ajouter un projet public

1. Le projet vit dans `projects/<slug>/` et fonctionne servi sous `/<slug>/` : chemins relatifs,
   ou `kit.paths.base` en SvelteKit. Sa sortie contient un `favicon.svg` à la racine. Ses clés
   `localStorage`, `sessionStorage` et ses cookies sont préfixés par le slug (CONTRACT.md).
2. Le chef ajoute l'entrée dans `projects.json` : `slug`, `title`, `description`, `date`, `spa`,
   `build` (`cwd`, `command`, `output`, `include`).
3. `.\deploy.ps1 -Stage`, puis le serveur en local sur `out/` pour vérifier.
4. `.\deploy.ps1 -ContentOnly -NoUnlisted`. Pas de restart : le manifeste est relu tout seul.

## Pages non listées

Servies sous **`f12.suns.red/unlisted`**. Elles ne sont accessibles qu'à qui connaît leur
identifiant. **Le nom du dossier de la page est le mot de passe.**

```
f12.suns.red/unlisted              → invite « Identifiant de page »
f12.suns.red/unlisted/<id>/        → unlisted/<id>/index.html
f12.suns.red/unlisted/<id>/a/b.js  → unlisted/<id>/a/b.js
```

Le dossier `unlisted/` du dépôt est **gitignoré** et c'est **la seule copie** des pages hors du
la prod. La prod n'en a qu'une copie, remplacée à chaque déploiement qui l'inclut.

Toutes les réponses de `/unlisted…` portent `Cache-Control: private, no-store`,
`X-Robots-Tag: noindex, nofollow, noarchive`, `Referrer-Policy: no-referrer`,
`X-Content-Type-Options: nosniff` et `X-Frame-Options: DENY`. L'invite a en plus une CSP stricte.

### Ajouter une page

1. Créer un dossier dans `unlisted/`, nommé par un identifiant **aléatoire**
   (`[guid]::NewGuid().ToString()` en PowerShell). Le nom doit faire 16 à 64 caractères parmi
   `A-Z a-z 0-9 _ -`, sinon le dossier est ignoré : un dossier « test » ou « maison » ne sera
   jamais servi.
2. Y mettre un `index.html` et ses fichiers. Liens **relatifs** uniquement (`./vendor/x.js`), et
   pas de CDN si on veut que tout reste derrière l'identifiant.
3. `.\deploy.ps1 -ContentOnly`. Pas de restart : le serveur relit la liste des dossiers à chaque
   requête.

Pour retirer ou révoquer une page, supprimer ou renommer son dossier, puis `-ContentOnly`. Si
`unlisted/` est vide en local, le script ne l'envoie pas (garde-fou pour un clone neuf) : pour
retirer la dernière page, la supprimer à la main en prod.

### Pages vidéo

Une page vidéo affiche une grille de vignettes 16:9. Un clic ouvre la vidéo dans un lecteur
affiché par-dessus la grille, et un clic en dehors du lecteur le referme.

```
unlisted/<id>/
  index.html     lecteur (autonome, aucune dépendance)
  videos/        les vidéos : .mp4, .m4v ou .webm (H.264 de préférence, son AAC ; pas d'AV1 à cause de Safari)
  posters/       généré : une vignette par vidéo
  videos.json    généré : la liste lue par la page
```

1. Déposer les fichiers dans `videos/`. Le nom de fichier sert de titre. Un préfixe « 01 - »
   fixe l'ordre et n'est pas affiché.
2. Lancer `.\videos.ps1` à la racine du dépôt (ffmpeg et ffprobe requis). Le script génère les
   vignettes et `videos.json`, et signale les formats qui ne passeraient pas partout. **Sans ce
   passage, une nouvelle vidéo n'apparaît pas.** `-Page <id>` pour une seule page, `-Force` pour
   régénérer les vignettes.
3. `.\deploy.ps1 -ContentOnly`.

Chaque vidéo a un lien direct : `…/<id>/#v=<nom du fichier>`. Le serveur répond aux requêtes
`Range` (206), sans quoi la barre de progression ne fonctionne pas.

**Limite du déploiement.** Un déploiement qui inclut `unlisted/` renvoie et remplace **tout** le
dossier, vidéos comprises (~95 Mo aujourd'hui). `-NoUnlisted` évite cet envoi quand seules
l'accueil ou les projets changent.

### Verrouillage

Toute tentative avec un identifiant inconnu compte comme un échec, qu'elle vienne de l'invite ou
d'une URL tapée directement (sinon on contournerait l'invite).

| Échecs consécutifs | Verrou |
|---|---|
| 1–2 | aucun |
| 3 | 15 min |
| 4 | 30 min |
| 5, 6, 7… | 1 h, 2 h, 4 h… doublé à chaque échec |
| 11 et + | 48 h (plafond) |

- **Pendant un verrou, rien n'est évalué.** Même un identifiant valide renvoie 404, et l'invite
  revient vide. Aucune réponse ne dit « verrouillé ».
- **Empreinte large.** Chaque échec compte sur 3 clés indépendantes :
  - `ip` : l'adresse IP, ou son /64 en IPv6 ;
  - `net` : le /24 en IPv4, le /48 en IPv6 ;
  - `fp` : un hash de l'User-Agent, de la langue, des client hints et du pays (en-tête du CDN).

  Il suffit qu'une seule clé soit verrouillée pour bloquer : changer d'IP ne suffit pas, changer
  de navigateur non plus.
- **Contrepartie de l'empreinte large.** Des inconnus du même /24, ou au profil navigateur
  identique (même UA, même langue, même pays), peuvent être bloqués par ricochet.
  `HeaderFingerprint: false` désactive la clé `fp`.
- **Remise à zéro.** Un accès réussi remet les compteurs du client à zéro. Ils sont aussi oubliés
  après 24 h de calme, comptées depuis la fin du dernier verrou.
- **Latence.** Chaque échec, et chaque tentative pendant un verrou, ajoute 0,4 à 0,9 s.
- **IP réelle.** Elle vient de `CF-Connecting-IP`, réécrit par le CDN. Cet en-tête n'est lu
  que si la connexion arrive de la boucle locale, c'est-à-dire du reverse proxy.
- **État en mémoire.** Un redémarrage efface tous les verrous. C'est aussi la procédure pour se
  débloquer soi-même : redémarrer le service.

Réglages dans `appsettings.json`, section `F12:Lock` : `FreeFailures`, `BaseLock`, `MaxLock`,
`Forget`, `Ipv4NetPrefix`, `Ipv6NetPrefix`, `HeaderFingerprint`, `MaxEntries` (plafond mémoire des
clés `ip`), `PenaltyMin` et `PenaltyMax` (latence).

Correctif de décembre 2026 : l'ancien calcul de durée débordait au 33e échec d'une même clé
(`OverflowException`), et cette clé n'était alors plus jamais verrouillée. Le plafond de 48 h
s'applique maintenant quel que soit le nombre d'échecs.

## Développement local

```powershell
just serve    # http://127.0.0.1:5310/, ouvert dans le navigateur
just stage    # reconstruit les projets dans out/sites
```

`just serve` sert `home/`, `projects.json` et `unlisted/` depuis le dépôt : recharger la page suffit.
Les projets viennent de `out/sites`, construit au premier lancement.

`dotnet run` prend `server/` comme dossier de travail : donner des chemins absolus. Pour tester
la progression du verrou, ajouter `--F12:Lock:BaseLock=00:00:03` (3 s, puis 6 s, 12 s…). On
simule des clients différents avec l'en-tête `CF-Connecting-IP`.

## Tests

```powershell
dotnet test server/tests
```

Ils couvrent le routage (accueil, 301, fallback SPA contre 404, `/api/projects`, slugs réservés,
cache, Range, 304), la sécurité des chemins (y compris des chemins bruts avec `..`) et le verrou
(succès, échec, verrou au 3e échec, identifiant valide refusé pendant le verrou, doublement,
plafond, clés `ip`/`net`/`fp`). Chaque test tourne sur une arborescence jetable dans `%TEMP%`,
sans latence de pénalité sauf le test qui la vérifie.
