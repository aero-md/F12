# Banquise

Mini-jeu de hasard : un pingouin traverse 7 icebergs. Chaque iceberg cède 1 fois sur 3 quand il atterrit dessus.

## Dans F12

Le jeu vit dans le dépôt F12 (`projects/penguinjump/`, slug `penguinjump`) et il est servi sous
**https://f12.suns.red/penguinjump/**. L'accueil de f12.suns.red le liste avec le titre, la description et
la date de `projects.json`.

- **Publication** : avec le déploiement du site entier, voir `deploy.example.ps1` à la racine du dépôt. Pas de
  build : seules les entrées `index.html`, `favicon.svg`, `css/` et `js/` sont copiées (`build.include`
  dans `projects.json`). `tests/`, `scene-demo.html` et ce README ne sont pas publiés.
- On ne recopie plus rien à la main dans une page unlisted : l'ancienne copie secrète est remplacée par
  cette URL publique. `E:\Dev\banquise` est l'ancienne source, gelée.
- **Chemins relatifs partout** : le jeu marche sous `/penguinjump/` comme en `file://`. Seule exception,
  voulue : le lien discret « ← F12 » du HUD pointe vers `/`, l'accueil.
- **Stockage** : une seule clé, `banquise.balance`. Elle garde son nom (exception actée dans
  `CONTRACT.md`) pour conserver le solde des joueurs de l'ancienne page secrète. Toute nouvelle clé doit
  être préfixée `banquise.`.
- `favicon.svg` : le pingouin sur sa banquise, aux couleurs de la palette ci-dessous.

## Règles

- Solde de départ : **1000 $**, sauvegardé dans le `localStorage`.
- On choisit une mise, puis deux boutons :
  - **Sauter** : le pingouin saute sur l'iceberg suivant. Le premier saut débite la mise (avant, elle reste modifiable).
  - **Encaisser** : on empoche `mise × 1,5ⁿ` (n = sauts réussis). Désactivé tant que n = 0.
- L'iceberg cède (p = 1/3) : pingouin à l'eau, **la mise est perdue**, le reste du solde est intact.
- 7e iceberg atteint : encaissement automatique à ×17,09.
- Solde à 0 (en pratique : sous 1 $, la mise minimale ; les gains arrondis au centime peuvent laisser quelques centimes) : bouton pour recharger 1000 $.
- Quitter ou recharger la page en pleine partie encaisse automatiquement le pot (même espérance que continuer).

## Équité

Survie à chaque saut : 2/3. Multiplicateur par saut : 3/2.
Après n sauts, le gain vaut `mise · (3/2)ⁿ` avec une proba `(2/3)ⁿ`, donc l'espérance est égale à la mise, quelle que soit la stratégie d'arrêt. Aucun avantage maison.

| n | multiplicateur | survie |
|---|---|---|
| 1 | ×1,5 | 66,7 % |
| 2 | ×2,25 | 44,4 % |
| 3 | ×3,375 | 29,6 % |
| 4 | ×5,0625 | 19,8 % |
| 5 | ×7,59375 | 13,2 % |
| 6 | ×11,390625 | 8,8 % |
| 7 | ×17,0859375 | 5,9 % |

## Lancer

Ouvrir `index.html` (double-clic, `file://` OK : scripts classiques, pas de modules ES, zéro dépendance, zéro build).
Pour l'essayer sous son vrai chemin, le servir sous `/penguinjump/` (serveur F12 local, voir `server/README.md`).
Tests : `bun test` dans ce dossier.

## Architecture

Scripts classiques chargés en `defer`, dans l'ordre `game.js` → `scene.js` → `main.js`. Chaque fichier s'accroche à `globalThis.Banquise` (`const B = (globalThis.Banquise ??= {})`).

| Fichier | Rôle |
|---|---|
| `index.html` | structure de la page (ne pas retirer `#scene` ni les balises de `scene.css` / `scene.js`) |
| `favicon.svg` | icône de l'onglet et de l'accueil F12 |
| `css/style.css` | HUD, contrôles, lien « ← F12 », palette `:root` |
| `css/scene.css` | styles de la scène |
| `js/game.js` | logique pure, sans DOM |
| `js/main.js` | branchement DOM, HUD, boutons |
| `js/scene.js` | scène animée |
| `tests/` | `bun test` |
| `scene-demo.html` | banc de la scène seule (non publié) |

La palette est dans `css/style.css` (`:root`). La scène s'en sert sans la modifier : une couleur propre à la scène se déclare dans `css/scene.css`.

### `Banquise.game` (js/game.js)

Objet gelé, sans DOM. Montants en **centimes entiers**, mise en **dollars entiers**.

- Constantes : `COUNT` (7), `START_BALANCE` (100000), `DEFAULT_STAKE` (10), `STORAGE_KEY` (`"banquise.balance"`), `BREAK_NUM` / `BREAK_DEN` (1/3), `STATUSES`.
- Maths : `multiplier(n)` → 1,5ⁿ ; `payout(stakeCents, n)` → `round(mise × 1,5ⁿ)` exact (BigInt, demi supérieur) ; `survival()` → 2/3.
- Format fr : `multiplierLabel(n)` → `"×3,38"` ; `formatMoney(cents)` → `"1 000 $"`, `"1 012,50 $"` (espaces insécables) ; `formatPercent(ratio)` → `"66,7 %"`.
- Hasard : `cryptoUint32()` (un `crypto.getRandomValues` par tirage, pas de réserve) ; `randomBelow(n, next)` (rejet des valeurs ≥ plus grand multiple de n, pas de biais de modulo) ; `drawBreak(next)` → `true` si l'iceberg cède.
- `isTerminal(status)`.
- `create({ rng, storage, balance })` → une partie. `rng` : `() => uint32` (défaut `cryptoUint32`, injectable pour les tests). `storage` : `{ getItem, setItem }`, `null` = pas de persistance, défaut = `localStorage` s'il est accessible (absent, qui lève ou corrompu → 1000 $). `balance` : solde initial forcé.

Une partie expose :

| Méthode | Effet |
|---|---|
| `snapshot()` | `{ status, balance, stake, stakeCents, maxStake, n, count, multiplier, cashValue, nextValue, survival, lastPayout, canEditStake, canJump, canCashOut, canRefill }` |
| `checkStake(dollars)` | `null` si jouable, sinon `"format"` / `"min"` / `"max"` |
| `setStake(dollars)` | seulement en `ready` ; lève si invalide |
| `jump()` | tire au sort **puis** applique (si le RNG lève, rien ne bouge) ; le 1er saut débite la mise → `{ to, breaks, status, n, payout }` |
| `cashOut()` | seulement en `playing` avec n ≥ 1 → `{ payout, n }` |
| `newRound()` | fin de partie → `ready` ; mise ramenée au solde si besoin |
| `refill()` | solde < 1 $ hors partie en cours → 1000 $, mise remise à 10 $ |

États : `ready` (mise modifiable) → `playing` (n ≥ 1 saut réussi) → `lost` | `won` (7e iceberg, encaissé d'office) | `cashed`. Le solde est sauvegardé à chaque changement.

`main.js` crée la partie, passe les libellés `multiplierLabel(1…7)` à la scène, n'affiche l'issue d'un saut qu'une fois la promesse de la scène résolue (filet de sécurité : 6 s), et verrouille tous les contrôles pendant ce temps. Raccourcis : Espace = sauter, Entrée = encaisser (ou rejouer en fin de partie), seulement quand le focus n'est ni dans la saisie ni sur un bouton (un bouton focalisé au clavier garde son activation native ; après un clic souris, le focus est rendu à la page).

## Contrat de la scène

`Banquise.createScene(container, { count, labels })` → `scene`

- `container` : l'élément `#scene`, vide. La scène le remplit et s'adapte à sa taille (responsive, lisible dès 360 px de large).
- `count` : nombre d'icebergs (7).
- `labels` : tableau de `count` chaînes affichées sur les icebergs (ex. `"×1,50"`), fourni par `main.js`.

Méthodes :

- `scene.reset()` : pingouin sur la rive de départ (position 0), icebergs intacts, animations en cours annulées. Synchrone.
- `scene.jump(to, breaks)` → `Promise<void>` : saut de la position courante vers l'iceberg `to` (toujours courante + 1, de 1 à `count`). Si `breaks` vaut `true`, l'iceberg craque à l'atterrissage et le pingouin tombe à l'eau. Se résout à la fin de l'animation (~1,5 s max, ~2,5 s avec la chute).
- `scene.cashOut()` → `Promise<void>` : petite célébration sur place. Se résout à la fin (~1,5 s max).

`game.js` tire au sort **avant** l'animation : la scène ne tire jamais au sort, elle joue ce qu'on lui dit. `main.js` désactive les boutons tant qu'une promesse est en cours.
Avec `prefers-reduced-motion`, la scène raccourcit ou simplifie ses animations, mais les promesses se résolvent toujours.
