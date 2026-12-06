# Icônes

Remplace l'ancien `ICONS_NEEDED.md` : le thème Win7 est désormais complet.

## Convention

`src/lib/assets/icons/<theme>/<base>_<taille>.png`, PNG à fond transparent, tailles **16 / 32 / 48**.

Le mapping `iconKey → base` vit dans `src/lib/stores/theme.svelte.ts` (`iconKeyToFile`). La
résolution passe par `themeState.icon(key, size)`, qui retombe en cascade sur `default_<taille>.png`
du thème courant, puis sur celui de win95. **En dev, chaque repli émet un `console.warn`** — si tu
vois `[icons] no "x" 16px icon…` dans la console, c'est qu'il manque un fichier.

## Provenance — thème Win7

Icônes extraites des ressources système de Windows 7, via le dépôt public
[`Visnalize/resources`](https://github.com/Visnalize/resources) (`icons/win7/`), qui alimente
<https://win7icons.visnalize.com/>.

> ⚠️ Ce sont des ressources Microsoft. C'est bon pour un pastiche personnel ; à revoir si le projet
> prend un tour commercial.

Régénération : `bun run scripts/extract-win7-icons.ts src/lib/assets/icons/win7`.
Le script télécharge les `.ico`, décode les frames BMP **natives de chaque taille** (plutôt que de
réduire le 256 px, ce qui perdrait le dessin retouché à la main des petites tailles) et les
réencode en PNG. Il ne réduit qu'en dernier recours, quand l'icône source n'a pas la taille voulue
— c'est le cas de `shutdown` en 16 px.

Pour ajouter ou changer une icône : édite la table `ICONS` en tête du script et relance-le.

| iconKey | Fichier source (`icons/win7/…`) | Rendu |
|---|---|---|
| `about` | `Filetypes, Devices, Miscellaneous/imageres_81.ico` | « i » bleu |
| `gears` | *(déjà présent avant)* | engrenage |
| `converters` | `Tasks/DxpTaskSync_50.ico` | tableau bleu |
| `gameOfLife` | `WMP12 Icons/WMP 12 23.ico` | grille de cellules |
| `imageConvert` | `WMP12 Icons/WMP 12 24.ico` | photos encadrées |
| `wallpaper` | `Default Programs/mspaint_2.ico` | palette de peinture |
| `controlPanel` | `Control Panel/imageres_27.ico` | écran + réglages |
| `minesweeper` | `Games/MineSweeper_111.ico` | marguerite *(voir note)* |
| `tetris` | `Action Center/ActionCenterCPL_6.ico` | mur de briques |
| `pokemonQuiz` | `Games/PurblePlace_102.ico` | yeux *(voir note)* |
| `shutdown` | `Control Panel/powrprof_513.ico` | bouton power |

Pas d'entrée `start` : l'orbe Démarrer Aero est dessinée à partir des images de fond
(`assets/images/start_aero*.png`), pas via `themeState.icon()`.

### Notes sur deux choix discutables

- **`minesweeper` = une marguerite.** C'est la *vraie* icône du Démineur de Windows 7 (le jeu
  avait un thème « jardin de fleurs »). Authentique, mais pas évident si on cherche une mine.
- **`pokemonQuiz` = les yeux de Purble Place.** Le « ? » bleu qui semblait naturel était, à 16 px,
  impossible à distinguer du « i » bleu de `about`. Purble Place est coloré et reconnaissable
  immédiatement dans la barre des tâches.

Les deux se changent en une ligne dans le script d'extraction.

## Thème Win95

Pixel art fait main, 16 et 32 px seulement (pas de 48).

Trou connu, non corrigé : **`controlPanel` partage l'icône de `wallpaper`** — il n'existe pas
d'icône Win95 dédiée, et en dessiner une sort du cadre. Cosmétique.

`video_16.png` (utilisé par `gameOfLife`) a été généré par réduction 2:1 au plus proche voisin
depuis `video_32.png`, pour ne pas lisser le pixel art :
`bun run scripts/shrink-win95-icon.ts <source_32.png> <sortie_16.png>`

Assets orphelins : `crt_on_*` / `crt_off_*` correspondent à un effet CRT retiré du code
(cf. `TECH_REVIEW.md` §7).
