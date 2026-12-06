# F12 — Plan de reprise

Plan d'exécution basé sur `TECH_REVIEW.md` (caveats §1-§25) et `STATUS.md` (état fonctionnel).
Chaque tâche porte un ID (`P1.3`) pour pouvoir la citer en discussion ou en commit.

**Principe d'ordonnancement** : on répare les fondations avant de peindre. Les phases 0 et 1
n'ajoutent aucune fonctionnalité visible mais font tomber une bonne partie des bugs mobile et
rendent le travail sur la taskbar Aero faisable sans se battre contre des décalages fantômes.

## Règles de travail

- Un commit par tâche (ou par groupe cohérent), jamais refactor + feature mélangés
- `bun run check` doit rester à **0 erreur / 0 warning** avant chaque commit
- On coche les cases ici et on met à jour `STATUS.md` au fil de l'eau
- Branche `alt-ui`. Merge vers `main` à la fin de la phase 3 au plus tôt
- Toute déviation du plan se note ici, pas dans la tête

---

## Phase 0 — Hygiène

*Zéro risque, zéro logique touchée. Rend le repo lisible et allège le bundle avant qu'on empile
du code dessus.*

- [ ] **P0.1** Commiter le correctif en attente sur `AppTaskbar.svelte` (chemins des images de
      l'orbe Démarrer, `./src/lib/...` → `../../assets/...`). Sans ça l'orbe est cassée en prod.
- [x] **P0.2** ~~Supprimer le code mort (§7)~~ — **fait** : `Shared/Navbar.svelte`, `stores/navbar.svelte.ts`,
      `Shared/FpsCounter.svelte`, `HybridDiagrams/GearsCanvas.svelte`,
      `Shared/ThemeToggle.svelte`, `lib/ThemeToggle.svelte`, `lib/theme.svelte.ts`.
      Nettoyer `stores/index.ts` et `components/index.ts` en conséquence.
- [~] **P0.3** *Partiel.* Groupe `gearsCanvas` supprimé (son consommateur n'existe plus). Le reste attend une passe manuelle : le scan automatique renvoie 200+ faux positifs à cause des clés dynamiques du quiz. Cibles restantes (§6, §7) : groupes `about.card*`, `pageTitle.*`,
      `nav.wallpaper`, `nav.home`. Attention : les natures du quiz Pokémon (`pokemonQuiz.n*`) sont
      construites dynamiquement — **ne pas y toucher**.
- [x] **P0.4** ~~Retirer Google Fonts / Fredoka~~ — **fait** (§15). Une requête tierce bloquante
      pour une police qu'aucun pixel affiché n'utilisait.
- [x] **P0.5** ~~Source maps hors prod~~ — **fait** (§14), via `mode` de Vite. Build : **5,3 → 4,3 Mo**, 0 fichier `.map` livré.
- [x] **P0.6** ~~Assets CRT orphelins~~ — **supprimés** (récupérables dans git). Consigne d'origine : Supprimer les assets orphelins `icons/win95/crt_on_*`, `crt_off_*` (§7) — ou
      rouvrir un ticket "effet CRT" si tu veux le remettre un jour. Décider maintenant.
- [x] **P0.7** ~~`win7ref.css` hors racine~~ — **fait**, déplacé dans `docs/` avec un `docs/README.md` qui note la provenance et l'avertissement de licence. Consigne d'origine : Déplacer `win7ref.css` dans `docs/` (ou hors repo) et le commiter avec une ligne
      d'attribution (source : `win7simu.visnalize.com`) (§25).
- [x] **P0.8** ~~Réécrire le README~~ — **fait**. Consigne d'origine : Réécrire `README.md` : c'est encore le template `sv` par défaut et il parle de
      `npm` alors que tout tourne sous Bun (§25).

**Definition of done** : `bun run check` clean, `bun run build` passe, taille de `build/` mesurée
et notée ici pour comparaison → *avant : 5,1 Mo*.

---

## Phase 1 — Fondations du fenêtrage

*Le cœur du sujet. C'est d'ici que sortent les bugs mobile (§1, §3) et les décalages Aero (§5).*

- [x] **P1.1** ~~Unifier `--taskbar-height` (§5)~~ — **fait**. Source unique dans
      `theme-vars.css` (32 px retro / 40 px aero, + `--taskbar-btn-height`), lue en JS par
      `taskbarHeight()` dans `windows.svelte.ts`. Tous les fallbacks divergents et les
      `window.innerHeight - 32` en dur ont sauté. Les hauteurs mobiles redéfinissent la variable
      localement sur `.taskbar.mobile` pour que le menu reste aligné.
- [x] **P1.2** ~~Machine à états des fenêtres~~ — **fait** (§8). Consigne d'origine : Refondre l'état des fenêtres (§8) : remplacer le trio `visible`/`running`/
      `maximized` par un `status: 'closed' | 'minimized' | 'open' | 'maximized'` et **une seule**
      fonction de transition. `toggle`/`show`/`hide`/`open`/`close`/`showExclusive` deviennent des
      raccourcis au-dessus.
      → fait tomber **§1** (écran blanc mobile) mécaniquement.
- [x] **P1.3** ~~Stratégies de layout desktop/mobile~~ — **fait** (§3), réappliquées au changement de media query. Consigne d'origine : Sortir la logique mobile de chaque méthode du store vers une stratégie de layout
      dédiée (`desktopLayout` / `mobileLayout`), appliquée aussi **au changement de media query**
      et pas seulement au premier montage (§3).
- [x] **P1.4** ~~Persistance versionnée~~ — **fait** (§23), schéma v2, session restaurée au rechargement. Consigne d'origine : Persistance (§23) : sauvegarder l'état réel (dont `status`), versionner le schéma
      (`{v: 1, windows: [...]}`) et jeter proprement un `localStorage` d'une autre version.
      Décider explicitement du comportement au reload : restaurer les fenêtres ouvertes (QOL
      demandée dans `STATUS.md`) plutôt que "tout fermé mais quatre boutons dans la taskbar".
- [x] **P1.5** ~~Couper le rAF des fenêtres masquées~~ — **fait, mais pas via le contexte** : il ne
      survit pas à la frontière `children` + `import()` dynamique (§10). Remplacé par un
      `IntersectionObserver` (`utils/windowActive.svelte.ts`). Mesuré : 0 frame et 0 redraw quand
      la fenêtre est minimisée, 2 redraws au lieu de 14 quand elle est visible mais à l'arrêt.
- [x] **P1.6** ~~Pointer Events~~ — **fait** (§22). Consigne d'origine : Passer le drag de fenêtre aux Pointer Events + `setPointerCapture` (§22) : règle
      d'un coup le drag tactile sur tablette et le drag qui lâche hors fenêtre navigateur.
- [x] **P1.7** ~~Casser le barrel (§9)~~ — **fait**, vérifié sur le build : plus aucune chaîne de `PokemonQuiz`/`PngToIco`/`GearsSvg` dans le chunk de route. Consigne d'origine : : importer les composants partagés par chemin direct,
      réserver `index.ts` aux types. Vérifier dans le build que `PokemonQuiz`/`PngToIco`/`GearsSvg`
      sortent bien du chunk initial.
- [x] **P1.8** ~~Registre avec `load: () => import(...)`~~ — **fait**, `+page.svelte` passe de 163 à 20 lignes. Consigne d'origine (§12) et générer les
      fenêtres par un `{#each}` — supprime le mapping recopié à la main et ~100 lignes de
      `+page.svelte`, avec ses `{#await}` imbriqués à trois niveaux.
- [x] **P1.9** ~~`titleKey` unique source du titre~~ — **fait**, le store ne porte plus ni `title` ni `iconKey`. Consigne d'origine (§11) : supprimer la prop `title`
      passée depuis `+page.svelte` et le `$effect` de `AppTaskbar:33-39` qui mute le store depuis
      un composant d'affichage.

**Definition of done** : desktop retro identique à avant (aucune régression visuelle), taille du
chunk initial mesurée et comparée, `bun run check` clean.

---

## Phase 2 — Mobile

*Après P1.2/P1.3, une partie est déjà réparée. Ici on ferme le reste et on valide sur vrai
matériel.*

- [x] **P2.1** ~~§1, écran blanc à la fermeture~~ — **corrigé en avance** (le dialogue de
      bienvenue s'appuyait dessus) : `fallbackToHome()` et `showExclusive()` posent désormais
      `running = true`. Reste à **confirmer sur un vrai téléphone**, pas seulement en émulation.
- [x] **P2.2** ~~Menu démarrer accessible sur mobile~~ — **fait** (§2), le menu liste les 10 programmes lançables. Consigne d'origine : Rendre le menu démarrer accessible sur mobile (§2). Deux options à trancher :
      soit `<StartMenu>` s'ouvre aussi depuis le hamburger, soit le menu hamburger liste **tous**
      les programmes `inStartMenu` et pas seulement ceux déjà lancés.
      → **bloquant** : sans ça, pas de changement de thème ni de fond d'écran sur téléphone.
- [ ] **P2.3** Recenser les bugs restants sur vrai device (Android + iOS si possible). Consigner
      chaque bug trouvé dans `STATUS.md` §2 avant de corriger, pour ne rien perdre.
- [x] **P2.4** ~~Cibles tactiles~~ — **fait** : sélecteur de langue 36 px, titlebar 40 px et boutons 36×32 en mobile. Consigne d'origine : Cibles tactiles (§ `STATUS.md` mobile) : sélecteur de langue à 20 px et boutons de
      titlebar à 16×14 → viser 40 px minimum de zone cliquable sur mobile.
- [x] **P2.5** ~~Débordements horizontaux~~ — **fait** : le quiz passe en largeur fluide plafonnée à 350 px. Consigne d'origine : Débordements horizontaux : `PokemonQuiz.svelte:292` en `width: 350px` fixe, et le
      `<svg width={svgSize}>` de `GearsSvg.svelte:368`. Passer en largeur fluide plafonnée.
- [ ] **P2.6** Vérifier le comportement du sélecteur de langue et des dropdowns sous le clavier
      virtuel et en paysage.

**Definition of done** : une checklist de tests manuels écrite dans `STATUS.md` (ouvrir/fermer/
naviguer/changer thème/changer langue/pivoter l'écran), passée sur un téléphone réel.

---

## Phase 3 — Taskbar Aero

*Le morceau visible. `docs/win7ref.css` (après P0.7) sert de référence — notamment
`.taskbar__wrapper`, `.taskbar__main-item` et le glow positionnel.*

- [x] **P3.1** ~~`backdrop-filter` sur la taskbar~~ — **fait**. `blur(12px) saturate(1.5)` via
      `--taskbar-glass-blur`. Au passage `--win-taskbar-bg` part maintenant de `--theme-color`
      (bleu clair, comme la référence) au lieu d'un navy opaque : la barre était assombrie deux
      fois et perdait tout effet de verre.
- [x] **P3.2** ~~Horloge réelle~~ — **fait**. Heure + date sur deux lignes en Aero, heure seule en
      Retro (avec la date complète en tooltip), formats via `toLocaleTimeString`/`DateString`
      suivant la locale. Le `setInterval` 1 Hz est remplacé par un `setTimeout` recalé sur la
      minute.
- [x] **P3.3** ~~Bouton "Afficher le bureau"~~ — **fait**. Lamelle de 12 px pleine hauteur à
      l'extrême droite, masquée en Retro. `windowsState.showDesktop()` minimise tout puis
      restaure ce qu'il avait minimisé.
- [x] **P3.4** ~~Zone de notification~~ — **fait**. Chevron d'overflow + icônes réseau/volume en
      SVG inline. Le chevron ouvre un flyout en verre qui contient le raccourci de changement de
      thème (la fonctionnalité prévue par `THEME_PROGRESS.md` §8, jamais câblée jusqu'ici).
- [x] **P3.5** ~~Glow de survol positionnel~~ — **fait**, et poussé plus loin : le halo suit le
      curseur (`--taskbar-item-x` écrit au `pointermove`) **et** prend la couleur dominante de
      l'icône du programme (`utils/dominantColor.ts`), comme la vraie Superbar. Les icônes sans
      couleur saturée retombent sur le bleu par défaut.
- [x] **P3.6** ~~Orbe Démarrer~~ — **fait**. Déborde de 4 px au-dessus du bord haut, halo bleu au
      survol et à l'ouverture du menu. Branche morte `isWin7 ? 48 : 16` supprimée (§20).
- [x] **P3.7** ~~Dédupliquer `.task-btn`~~ — **fait**, la copie morte de `win7.css` est supprimée
      (§19).
- [x] **P3.10** *(non prévu — trouvé en route)* **Les carreaux des fenêtres ouvertes étaient
      vides** : dans l'état actif, `background-image: none` était déclaré *après* le shorthand
      `background`, ce qui effaçait les trois dégradés du verre. Corrigé, et les trois états de la
      Superbar sont maintenant distincts : minimisée (pas de carreau) / ouverte / focus (carreau
      éclairé de l'intérieur). Icônes passées de 24 à 32 px comme la référence.
- [ ] **P3.8** *(optionnel, gros)* Vignettes Aero Peek au survol d'un bouton de tâche.
- [ ] **P3.9** *(optionnel)* Groupement/empilement des fenêtres et épinglage.

**Écarts restants connus** : pas de vignettes Peek, pas de groupement/épinglage, pas d'animation
de minimisation. Le chevron d'overflow est un anachronisme assumé en thème Retro (Win95 n'en avait
pas) — gardé parce qu'il porte le raccourci de thème.

---

## Phase 4 — Icônes Win7

> **Source retenue** : `https://win7icons.visnalize.com/` (banque d'icônes Win7 extraites des
> ressources système). Vérifier la licence/attribution avant de commiter les fichiers.
> Bonus : dès que les vraies icônes seront en place, le halo de survol de la taskbar prendra
> automatiquement une couleur différente par programme (cf. P3.5).

- [x] **P4.1** ~~Produire les 10 clés manquantes en win7~~ — **fait**, 30 PNG en 16/32/48.
      Extraites des `.ico` système via `scripts/extract-win7-icons.ts` (décodage des frames BMP
      natives + réencodage PNG, écrit pour l'occasion). Détail et provenance dans `ICONS.md`.
      `start` n'était pas nécessaire : l'orbe Aero est une image de fond.
- [x] **P4.2** ~~`console.warn` en dev sur repli d'icône~~ — **fait**. Il a immédiatement attrapé
      P4.3 tout seul, ce qui valide l'intérêt.
- [x] **P4.3** ~~`video_16.png` manquant~~ — **fait** (réduction 2:1 au plus proche voisin, via
      `scripts/shrink-win95-icon.ts`). **`controlPanel` partage toujours l'icône de `wallpaper`
      en win95** : il n'existe pas d'icône Win95 adaptée et en dessiner une sort du cadre.
      Assumé, noté dans `ICONS.md`.

---

## Phase 5 — QOL desktop retro

*Le thème win95 est fini visuellement ; ici c'est du confort. Chaque item est indépendant, à
piocher selon l'envie.*

- [ ] **P5.1** Redimensionnement des fenêtres (poignées de bord + coin)
- [ ] **P5.2** Raccourcis clavier : Échap ferme le menu démarrer, Alt+Tab, Win+flèches
- [ ] **P5.3** Icônes sur le bureau + double-clic pour lancer
- [ ] **P5.4** Menu contextuel clic droit (bureau et boutons de taskbar)
- [ ] **P5.5** Snap aux bords à la Aero Snap (bénéficie aux deux thèmes)

---

## Phase 6 — Finitions & dette restante

- [x] **P6.1** ~~FOUC~~ — **fait** (§16). Consigne d'origine : FOUC de thème (§16) : script inline dans `app.html` qui lit `localStorage` avant le
      premier paint. Aujourd'hui un utilisateur en Aero voit le bureau Win95 pendant une frame.
- [x] **P6.2** ~~viewport en double~~ — **fait** (§17), zoom réactivé. Consigne d'origine : Balise `viewport` en double et contradictoire (§17) : en garder une, et rendre le
      zoom (supprimer `user-scalable=no`).
- [x] **P6.3** ~~`lang` synchronisé~~ — **fait** (§18). Consigne d'origine : `lang` de `<html>` synchronisé sur la locale active au lieu de `"en"` en dur (§18).
- [x] **P6.4** ~~Fallback `color()`~~ — **fait** (§21). Consigne d'origine : Fallback pour `color(from ... srgb r g b / 0.5)` (§21) : sur Firefox < 128 la
      déclaration `background` entière saute, la fenêtre focus perd son fond.
- [x] **P6.5** ~~Poids des assets~~ — **fait** (§14), build 5,3 → 2,3 Mo. Consigne d'origine : Assets (§14) : `Frutiger_Aero.jpg` (2,2 Mo) et `GaugeDiagram/background.png`
      (602 Ko) → WebP/AVIF, et chargement paresseux des fonds d'écran (`import.meta.glob` lazy ou
      `static/`) au lieu des imports statiques de `wallpaper.svelte.ts:1-7`.
- [x] **P6.6** ~~Petites dettes~~ — **fait** : z-index renormalisés, `randomPos` en bande relative, listener `resize` non réempilé. Consigne d'origine : Petites dettes : renormaliser les `zIndex` au focus (`nextZ` non borné),
      `randomPos()` qui suppose des fenêtres 520×380 alors qu'elles sont en `max-content`,
      listener `resize` jamais retiré dans `init()` (§25).
- [x] **P6.7** ~~CI minimale~~ — **fait** : `.github/workflows/check.yml` lance `check` + `build`. Consigne d'origine : CI minimale (§25) : `bun run check` + prettier en pre-commit ou en GitHub Action.
      Le dossier `.github/` ne contient aujourd'hui qu'un `copilot-instructions.md`.

---

## Phase 7 — Contenu

*Bonus, une fois que la maison tient debout.*

- [x] **P7.1** ~~Jeu de la vie~~ — **fait**. Menu de choix de mode, puis simulation : grille qui
      s''adapte à la fenêtre, slider de vitesse (1-30 gén/s), clic pour basculer une case et
      glissé pour peindre à la Paint (le premier clic décide dessiner/effacer, et le trait est
      interpolé pour ne pas être pointillé). Plus pause/pas-à-pas/aléatoire/effacer, sans quoi
      dessiner sur une simulation qui tourne est intenable. Grille torique. Rendu volontairement
      identique en Retro et en Aero (aucune surcharge `[data-theme]` dans ces composants).
      `life.ts` prend déjà la règle en paramètre, donc **le mode avancé sera un travail d''UI,
      pas une réécriture** — il est affiché désactivé avec un badge « bientôt ».
- [ ] **P7.2** Démineur (placeholder "Bientôt disponible")
- [ ] **P7.3** Tetris (placeholder "Bientôt disponible")
- [ ] **P7.4** Rendre fonctionnels les éléments inertes du menu démarrer Aero : recherche
      (`readonly`), "Tous les programmes", "Arrêter"

---

## Hors plan initial — fait à la demande

- [x] **Fenêtre de premier lancement** : au tout premier chargement, un dialogue centré propose
      Rétro (défaut) ou Aero avec un aperçu miniature de chaque bureau, explique de quoi il
      s'agit, et indique le chemin pour en changer plus tard
      (*Démarrer → Panneau de configuration → Personnalisation*). Sélectionner applique le thème
      immédiatement (un sélecteur de thème sans aperçu ne sert à rien), "Valider" confirme et
      retire la fenêtre définitivement. Fermer par la croix vaut acceptation de ce qui est
      affiché — c'est un accueil, pas un nag.
      Fichiers : `components/Welcome/WelcomeDialog.svelte`, `stores/firstRun.svelte.ts`,
      programme `welcome` dans `programs.svelte.ts`, ouverture dans `+layout.svelte`.
      Drapeau `localStorage` : `f12-first-run-done`, devenu `win7.first-run-done` en déc. 2026
      (préfixe par projet, cf. `STATUS.md`).

---

## Chemin critique

Si le temps manque, la séquence minimale qui donne le plus de valeur :

```
P0.1 ──► P1.1 ──► P1.2 ──► P2.2 ──► P3.1 ──► P3.2 ──► P4.1
 fix     hauteurs  état     menu     flou     horloge  icônes
 orbe    unifiées  fenêtres démarrer taskbar  réelle   win7
                   (§1 mort) mobile
```

Les phases 5, 6 et 7 sont détachables et peuvent attendre indéfiniment sans bloquer le reste.
