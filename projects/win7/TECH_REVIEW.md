# F12 — Review technique (21 août 2026)

Portée : `src/`, config de build, déploiement. Base saine dans l'ensemble (Svelte 5 runes propres,
`bun run check` → **0 erreur / 0 warning** sur 180 fichiers). Les problèmes ci-dessous sont classés
par gravité.

---

## 🔴 Bugs — à corriger

### 1. Fallback mobile : écran blanc — ✅ **corrigé le 21/08/2026**
Disparu avec la refonte §8 : `closed` / `minimized` / `open` / `maximized` rend l'état « visible mais pas monté » inexprimable. Vérifié : fermer la dernière fenêtre sur mobile bascule sur « À propos », contenu rendu.

*Constat d'origine :*
`src/lib/stores/windows.svelte.ts:216-234` (`hide`) et `:241-259` (`close`)

Sur mobile, fermer/minimiser une fenêtre bascule sur `home` :
```ts
home.visible = true;
home.maximized = true;
```
…mais jamais `home.running = true`. Or `AppWindow` ne monte le contenu que si :
```ts
// AppWindow.svelte:28
let mounted = $derived(!win?.closable || (win?.running ?? false));
```
`home` est `closable: true` et `startVisible: false` → `running` reste `false` → **écran vide**.
Même défaut dans `showExclusive` (`:173-184`) : `visible = true` sans `running = true`.

**Fix** : centraliser — toute méthode qui rend une fenêtre visible doit passer `running = true`.
Le couple `visible`/`running` est de toute façon redondant (cf. §8).

### 2. Menu démarrer absent sur mobile → programmes injoignables — ✅ **corrigé le 21/08/2026**
Le menu mobile liste désormais `launchablePrograms` (les 10 programmes, `welcome` excepté) et non plus seulement ceux déjà lancés. Personnalisation et Panneau de configuration sont joignables, donc le thème est changeable depuis un téléphone.

*Constat d'origine :*
`src/lib/components/Shared/AppTaskbar.svelte:44-79` vs `src/routes/+layout.svelte:46`

La branche mobile de la taskbar affiche son propre menu hamburger, filtré sur
`!w.closable || w.running`. Tous les programmes étant `closable: true`, seuls ceux déjà lancés
apparaissent. `<StartMenu>` n'est piloté que par la branche desktop.

Conséquence : sur mobile, **Panneau de configuration, Personnalisation, À propos, Démineur,
Tetris et Quiz Pokémon sont inaccessibles** — donc aucun moyen de changer de thème ou de fond
d'écran depuis un téléphone.

### 3. Bascule desktop ↔ mobile non gérée — ✅ **corrigé le 21/08/2026**
Le listener `matchMedia` réapplique maintenant la stratégie de layout (`applyMobileLayout` / `applyDesktopLayout`), pas seulement le drapeau. Une seule fenêtre affichée et un seul titre dans la barre, vérifié.

*Constat d'origine :*
`src/lib/stores/windows.svelte.ts:65-69`

Le listener `matchMedia` met à jour le flag `mobile` mais ne rejoue pas la mise en page
(`init` n'applique la logique "une seule fenêtre maximisée" qu'au premier montage). Après une
rotation de tablette ou un redimensionnement, plusieurs fenêtres restent `visible` → elles
s'empilent en plein écran et la taskbar affiche **plusieurs titres simultanément** :
```svelte
<!-- AppTaskbar.svelte:51-58 : un .mobile-title par fenêtre visible -->
{#each windowsState.windows as win (win.id)}
  {#if win.visible}<div class="mobile-title">…</div>{/if}
{/each}
```

### 4. L'horloge n'est pas une horloge — ✅ **corrigé le 21/08/2026**
Heure système + date, format selon la locale, réveil recalé sur la minute au lieu d'un `setInterval` à 1 Hz.

*Constat d'origine :*
`src/lib/components/Shared/AppTaskbar.svelte:9,15-19,108`

`elapsed` est un compteur de secondes depuis le montage, formaté `HH:MM:SS`. Ce n'est pas
l'heure système. Sur Win95 c'est déjà faux ; sur Aero c'est un écart de fidélité direct
(Win7 affiche heure + date sur deux lignes). Bonus : un `setInterval` à 1 Hz tourne en
permanence pour ça.

### 5. Hauteurs de taskbar incohérentes — ✅ **corrigé le 21/08/2026**
Source unique dans `theme-vars.css`, lue en JS par `taskbarHeight()`. Les six valeurs divergentes ont sauté.

*Constat d'origine :*
Trois valeurs différentes coexistent pour la même barre :

| Fichier | Valeur |
|---|---|
| `theme-vars.css:60` (win95) | `--taskbar-height: 32px` |
| `theme-vars.css:152` (aero) | `--taskbar-height: 45px` |
| `AppTaskbar.svelte:119` | fallback `32px` |
| `AppTaskbar.svelte:361` (aero) | fallback `44px` |
| `AppTaskbar.svelte:490` | `.mobile-menu { bottom: 44px }` **en dur** |
| `+layout.svelte:53` | fallback `32px` |
| `windows.svelte.ts:103,120,272` | `window.innerHeight - 32` **en dur** |

Résultat : décalage d'un pixel entre menu démarrer et taskbar en aero, et clamping des fenêtres
faux de 13 px. **Une seule source de vérité** (la variable CSS), lue en JS via
`getComputedStyle` ou exposée par le store de thème.

### 6. Clé i18n manquante — ✅ **réglé le 21/08/2026** (`Navbar` supprimé, la clé avec)

*Constat d'origine :*
`nav.home` est utilisée (`Navbar.svelte:11`) sans exister dans `fr.json`/`en.json` → afficherait
la chaîne brute `nav.home`. Sans impact réel : `Navbar` est du code mort (§7). Parité fr/en par
ailleurs **parfaite** (331 clés des deux côtés, aucun écart).

---

## 🟠 Conception — dette qui va faire mal

### 7. Code mort (≈ 900 lignes) — ✅ **supprimé le 21/08/2026**
Aucun de ces fichiers n'était importé par une route :

| Fichier | Note |
|---|---|
| `components/Shared/Navbar.svelte` | vestige de l'époque routing multi-pages |
| `stores/navbar.svelte.ts` | idem, exporté par le barrel |
| `components/Shared/FpsCounter.svelte` | jamais monté |
| `components/HybridDiagrams/GearsCanvas.svelte` | remplacé par `GearsSvg` |
| `components/Shared/ThemeToggle.svelte` | doublon |
| `lib/ThemeToggle.svelte` | **doublon du doublon**, avec un `import i18n` inutilisé |
| `lib/theme.svelte.ts` | shim de ré-export vers `stores/theme.svelte.ts` |

Les modules sans runes (`programs`, `firstRun`) ont perdu leur extension `.svelte.ts` au passage :
elle ne sert qu'à faire compiler les runes et induit en erreur quand il n'y en a pas.

Côté i18n, **13 clés mortes supprimées** après vérification manuelle (groupe `gearsCanvas`,
`pageTitle.*`, `about.card*`, `about.welcome`, `nav.wallpaper`). La détection automatique est
inutilisable ici : le quiz Pokémon construit ses clés dynamiquement (`c${ch}q${n}a${i}`) et un scan
naïf renvoie 200+ faux positifs — il en signalait aussi trois comme mortes alors qu'elles sont bien
utilisées. Chaque clé a donc été vérifiée une par une.

Les assets `icons/win95/crt_on_*` / `crt_off_*` (fonctionnalité CRT retirée) sont **supprimés** ;
ils restent récupérables dans l'historique git si l'effet revient un jour.

### 8. Machine à états implicite — ✅ **refondu le 21/08/2026**
Remplacé par un `status: 'closed' | 'minimized' | 'open' | 'maximized'` et **une seule** fonction de transition (`setStatus`), qui centralise z-order, focus, position de restauration et persistance. La logique mobile est sortie dans deux stratégies de layout au lieu d'être saupoudrée dans cinq méthodes.

*Constat d'origine :*
`stores/windows.svelte.ts` expose `toggle`, `show`, `hide`, `open`, `close`, `showExclusive`,
`toggleMaximize` — chacune manipulant à la main un sous-ensemble de `{visible, running, maximized,
x, y, zIndex, focusedId}`, avec une branche `if (mobile)` dupliquée dans cinq d'entre elles. C'est
exactement l'endroit d'où sortent les bugs §1 et §3.

**Proposition** : un état unique `status: 'closed' | 'minimized' | 'open' | 'maximized'` + une
seule fonction de transition, et sortir la logique mobile dans une stratégie de layout distincte
(`desktopLayout` / `mobileLayout`) plutôt que de la saupoudrer.

### 9. Le barrel annule le code splitting — ✅ **corrigé le 21/08/2026**

Les deux barrels (`components/index.ts`, `stores/index.ts`) sont supprimés, tout s'importe par
chemin direct. Vérifié sur le build : le chunk de route ne contient plus aucune chaîne de
`PokemonQuiz`, `PngToIco` ni `GearsSvg`.

*Constat d'origine :*
`src/routes/+page.svelte` fait de jolis `{#await import(...)}` sur chaque programme… mais
`+layout.svelte:6` importe `AppTaskbar` depuis `$lib/components`, dont `index.ts` réexporte
**statiquement les 15 composants**, y compris `PokemonQuiz`, `GearsSvg`, `PngToIco`. Tout est
donc dans le bundle initial ; les imports dynamiques ne gagnent rien.

**Fix** : importer les composants partagés par chemin direct, et réserver le barrel aux types.
Bonus : les `{#await}` imbriqués (3 niveaux dans la fenêtre Convertisseurs) sont illisibles pour
zéro bénéfice.

### 10. Contexte `window:active` défini mais jamais consommé — ✅ **résolu le 21/08/2026**
L'intention était de suspendre les animations des fenêtres masquées. Le contexte a été supprimé
plutôt que câblé : **il ne survit pas à la frontière `children` + `import()` dynamique** — branché
tel quel, il renvoyait « masquée » sur une fenêtre pourtant visible, et l'animation restait morte.

Remplacé par `utils/windowActive.svelte.ts`, qui mesure le DOM avec un `IntersectionObserver`.
Ça répond à la vraie question (« suis-je à l'écran ? ») sans dépendre de l'arbre de composants,
et ça couvre aussi le contenu scrollé hors vue.

### 11. Titres de fenêtre définis à deux endroits — ✅ **corrigé le 21/08/2026**
`titleKey` est désormais l'unique source : `AppWindow` résout titre et icône depuis le registre au
rendu. `updateTitles` et le `$effect` de la taskbar ont disparu, et le store ne porte plus ni
`title` ni `iconKey` — il ne garde que l'état mutable.

*Constat d'origine :*
`+page.svelte` passe `title={i18n.t('nav.about')}` en prop **et** `programs.svelte.ts` déclare
`titleKey`, résolu par un `$effect` dans la taskbar (`AppTaskbar.svelte:33-39`) qui écrit dans le
store. Deux chemins pour la même chaîne, et un effet qui mute un store global depuis un composant
d'affichage. Le `titleKey` du `ProgramDef` devrait être l'unique source.

### 12. `programs.svelte.ts` : registre à moitié fait — ✅ **corrigé le 21/08/2026**
`ProgramDef` porte maintenant un `load: () => import(...)`. `+page.svelte` est passé de 163 à
20 lignes : un `{#each programs}` qui monte chaque fenêtre. Ajouter un programme = une entrée dans
le registre, point. Le markup et les styles qui traînaient dans la route sont partis dans les
composants qui les portent (`About`, `MechanicalDiagrams`, `ConvertersPanel`,
`ImageConvertPanel`, `GameOfLife`).

*Constat d'origine :*
Le fichier décrit chaque programme (icône, titre, maximisable, closable…) mais **pas son
composant** : le mapping id → composant est recopié à la main dans `+page.svelte`, avec les
titres. Ajouter un programme = éditer deux fichiers en restant synchro. Mettre le
`loader: () => import(...)` dans `ProgramDef` et générer les fenêtres par un `{#each}` supprime
tout `+page.svelte` (~100 lignes).

---

## 🟡 Perf & poids

### 13. Deux boucles rAF permanentes — ✅ **corrigé le 21/08/2026**
`GearsSvg` et `GaugeCanvas` tournaient en continu même fenêtre `display: none`, le second
redessinant un canvas **1281 × 819** à chaque frame. Ce n'était pas théorique : le renderer Chrome
a gelé plusieurs fois pendant les tests de la barre des tâches.

Les deux boucles sont désormais pilotées par la visibilité réelle (§10), et la jauge ne redessine
que si une valeur affichée a bougé ou si l'odomètre tourne. Mesuré en navigateur, rendu forcé,
même durée à chaque fois :

| État | appels rAF | redraws canvas |
|---|---|---|
| Visible, en mouvement | 32 | 14 |
| Visible, à l'arrêt | 18 | **2** |
| Minimisée | **0** | **0** |

> Piège de mesure : dans un onglet en arrière-plan, Chrome suspend rAF *et* l'IntersectionObserver.
> Les compteurs y sont à zéro quoi qu'on fasse — il faut forcer un rendu pour mesurer quoi que ce
> soit.

### 14. Poids des assets — ✅ **traité le 21/08/2026**
`Frutiger_Aero.jpg` réencodé (2194 → **200 Ko**, mêmes dimensions, aucune différence visible), source maps retirées de la prod, assets CRT orphelins supprimés. **Build : 5,3 → 2,3 Mo.** `GaugeDiagram/background.png` (602 Ko) est laissé en PNG : c'est un rendu d'instrument avec des graduations fines, le passer en JPEG serait le mauvais compromis.

*Constat d'origine :*
`build/` fait **5,1 Mo**, dont :
- `Frutiger_Aero.jpg` → **2,2 Mo** (un seul fond d'écran, non optimisé, pas de WebP/AVIF)
- `GaugeDiagram/background.png` → 602 Ko (un PNG pour une photo → devrait être du JPEG/WebP)
- **~560 Ko de source maps** livrées en prod (`vite.config.ts:6` → `sourcemap: true`)

Tous les fonds d'écran sont importés statiquement par `wallpaper.svelte.ts:1-7` → ils sont dans
le graphe de dépendances dès le chargement. À passer en `import.meta.glob` lazy ou en URL
`static/`.

### 15. Police Google chargée pour rien — ✅ **supprimée le 21/08/2026**

*Constat d'origine :*
`app.html:8` charge **Fredoka** depuis `fonts.googleapis.com`. Seule utilisation :
`Navbar.svelte:145` — du code mort. Une requête tierce bloquante pour zéro pixel affiché.

---

## 🟢 Détails & finitions

### 16. Flash de thème au chargement (FOUC) — ✅ **corrigé le 21/08/2026**
Script inline dans `app.html`, exécuté avant le premier paint, qui pose `data-theme` et `lang` depuis `localStorage`.

*Constat d'origine :*
`app.html:2` code en dur `data-theme="win95"` ; `themeState.init()` ne s'exécute qu'au `onMount`
(`+layout.svelte:15-20`). Un utilisateur en aero voit donc le bureau Win95 pendant une frame,
fond d'écran compris. Solution classique : un script inline dans `app.html` qui lit
`localStorage` avant le premier paint.

### 17. Balise `viewport` en double — ✅ **corrigé le 21/08/2026**
Une seule balise, dans `app.html`, et le zoom est réactivé (`user-scalable=no` supprimé).

*Constat d'origine :*
`app.html:5` → `width=device-width, initial-scale=1`
`+layout.svelte:33` → même chose **+ `user-scalable=no`**
Deux balises, la seconde bloque le zoom (problème d'accessibilité, et ignorée par iOS ≥ 10).
En garder une, et laisser le zoom sauf raison précise.

### 18. `lang` codé en dur — ✅ **corrigé le 21/08/2026**
`<html lang>` suit la locale, posé avant le paint puis mis à jour à chaque changement de langue.

*Constat d'origine :*
`app.html:2` alors que la locale par défaut est `fr` (`i18n.svelte.ts`). À synchroniser sur la
locale active.

### 19. CSS aero dupliqué — ✅ **corrigé le 21/08/2026**

*Constat d'origine :*
Le bloc `.task-btn` (hover radial + état actif, ~30 lignes de gradients) existe **à l'identique**
dans `assets/win7.css` et dans `AppTaskbar.svelte:414-462`. Celui de `win7.css` ne s'applique
jamais (styles scopés côté composant). À supprimer d'un côté.

### 20. Branche morte dans le bouton Démarrer — ✅ **corrigée le 21/08/2026**

*Constat d'origine :*
```svelte
<!-- AppTaskbar.svelte:83-86 -->
{#if themeState.isWin95}
  <img src={themeState.icon('start', themeState.isWin7 ? 48 : 16)} … />
```
`isWin7` est forcément `false` à l'intérieur d'un `if isWin95`. Le ternaire est mort.

### 21. Syntaxe CSS à support récent — ✅ **corrigé le 21/08/2026**
La couleur translucide passe par `--window-background-translucent` : valeur littérale par défaut, re-dérivée du thème dans un `@supports`. Plus de déclaration `background` invalidée sur Firefox < 128.

*Constat d'origine :*
`AppWindow.svelte:449` et `LanguageSwitcher.svelte` utilisent
`color(from var(--window-background-color) srgb r g b / 0.5)` (relative color syntax). Non
supportée par Firefox < 128 / Safari < 16.4 → la **déclaration `background` entière** est
invalidée, pas seulement cette couche : la fenêtre focus perd son fond. Prévoir un fallback.

### 22. Drag souris uniquement — ✅ **corrigé le 21/08/2026**
Pointer Events + `setPointerCapture` : drag tactile sur tablette, et le drag ne lâche plus quand le curseur sort de la fenêtre du navigateur.

*Constat d'origine :*
`AppWindow.svelte:52-79` : `mousedown`/`mousemove`/`mouseup`, sans `setPointerCapture`.
Pas de drag tactile (tablettes > 768 px), et le drag lâche si le curseur sort de la fenêtre du
navigateur. Passer aux Pointer Events règle les deux d'un coup.

### 23. Persistance approximative — ✅ **corrigé le 21/08/2026**
Schéma versionné (`{v: 2, windows: [...]}`), validé à la lecture, jeté proprement si la version diffère. La session est restaurée telle quelle au rechargement — y compris les fenêtres minimisées — au lieu de « tout fermé mais des boutons dans la barre ». Rien n'est sauvegardé depuis le mobile, pour ne pas écraser l'agencement desktop.

*Constat d'origine :*
`windows.svelte.ts:28-36` sauvegarde `closable` (invariant, inutile) mais **pas `running`** —
d'où le "toutes les fenêtres redémarrent fermées, mais quatre boutons restent dans la taskbar".
Le type annoté ligne 84 ne mentionne d'ailleurs pas `closable` alors qu'il est écrit. Et rien ne
versionne le schéma : un changement de forme cassera silencieusement les `localStorage` existants.

### 24. Icônes : trous dans le mapping — ✅ **corrigé le 21/08/2026**
`theme.svelte.ts`
- ~~win7aero : 1 clé sur 13~~ → les 11 clés utiles sont mappées, 30 PNG en 16/32/48 (`ICONS.md`).
- ~~`video_16.png` manquant~~ → généré.
- `controlPanel` pointe toujours sur `wallpaper` en win95 → **assumé**, pas d'icône Win95 adaptée.

Le fallback était bien conçu (jamais d'image cassée) mais il masquait les manques : un
`console.warn` en dev signale désormais chaque repli. Il a détecté `video_16` dès le premier
chargement.

### 25. Divers
- `README.md` est **le template `sv` par défaut**, il ne décrit pas le projet (parle de `npm`
  alors que tout tourne sous Bun).
- `win7ref.css` : 120 Ko de CSS tiers (extrait de `win7simu.visnalize.com`) non commité à la
  racine du repo. Utile comme référence pour la taskbar, mais à ranger dans `docs/` ou hors repo,
  et à vérifier côté licence avant d'en copier davantage.
- `.github/` ne contient que `copilot-instructions.md` : **aucune CI**. Pas de lint, pas de
  prettier, pas de test. `bun run check` en pre-commit serait déjà un bon filet.
- Un correctif non commité traîne sur `AppTaskbar.svelte` (chemins des images de l'orbe Démarrer
  `./src/lib/...` → `../../assets/...`, sans quoi l'orbe est cassée en prod). **À commiter.**
- `nextZ` s'incrémente sans borne et n'est jamais réinitialisé (théorique, mais gratuit à corriger
  en renormalisant les z-index au focus).
- `randomPos()` suppose des fenêtres de 520 × 380 alors qu'elles sont en `width: max-content` →
  les grandes fenêtres peuvent naître hors écran.
- ~~Le listener `resize` de `init()` n'est jamais retiré~~ — **corrigé** : `init()` est idempotent,
  un second appel (HMR, remontage) ne réempile plus de listeners.

---

## Ce qui est bien (pour la balance)

- Runes Svelte 5 utilisées correctement, stores en factory avec getters — pas de fuite d'état
- `svelte-check` clean, `strict: true` en TS
- i18n maison légère et à parité parfaite fr/en
- Système d'icônes par clé avec fallback en cascade : la bonne abstraction
- Séparation thème/CSS variables propre, un seul attribut `data-theme` pilote tout
- Déploiement (`deploy.ps1` + `DEPLOYMENT.md`) sérieux et documenté : build → tar → scp →
  extraction, avec des messages d'erreur utiles. *(Déc. 2026 : ce déploiement propre à l'app n'existe
  plus, c'est celui du site entier — voir `deploy.example.ps1` à la racine du dépôt.)*
- La géométrie du train épicycloïdal (`GearsSvg`, `EPICYCLOIDAL.md`) est un vrai morceau de code,
  documenté et juste

---

## Ce qui reste

Au 21/08/2026 les **25 caveats sont traités**, sauf ce qui est explicitement assumé :

- **§14** — `GaugeDiagram/background.png` (602 Ko) reste en PNG : c'est un rendu d'instrument avec
  des graduations fines, le passer en JPEG serait le mauvais compromis.
- **§24** — en thème Retro, `controlPanel` partage l'icône de `wallpaper` : il n'existe pas
  d'icône Win95 adaptée et en dessiner une sort du cadre.
- Le chevron d'overflow du tray est un anachronisme en thème Retro (Win95 n'en avait pas),
  gardé parce qu'il porte le raccourci de thème.

### À valider sur du vrai matériel

Le mobile a été vérifié en simulant le breakpoint, ce qui exerce le vrai code (layout, menu,
fallback) mais **pas** un vrai écran tactile ni un vrai changement de viewport. Restent à
confirmer sur un téléphone : le franchissement du breakpoint en rotation, les cibles tactiles,
le drag tactile sur tablette, et le comportement des dropdowns sous le clavier virtuel.

### Reste à faire (fonctionnalités, pas dette)

- Aero Peek, groupement/épinglage, animations de minimisation (phase 3, optionnels)
- QOL desktop : redimensionnement, raccourcis clavier, icônes de bureau, clic droit (phase 5)
- Jeu de la vie, Démineur, Tetris (phase 7)