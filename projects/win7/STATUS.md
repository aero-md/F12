# F12 — État des lieux (21 août 2026)

Reprise du projet après ~4 mois de pause (dernier commit : 14 mai 2026, branche `alt-ui`).

## Rappel de l'objectif

Bureau web façon Windows, avec deux thèmes :
- **`win95`** ("retro") — pastiche Windows 95
- **`win7aero`** ("aero") — pastiche **Windows 7 Aero**, c'est la cible de fidélité visuelle

Contenu : diagrammes mécaniques (train épicycloïdal hybride + jauge IS300h), convertisseurs
carburant, PNG→ICO, quiz Pokémon, et quelques jeux placeholder.

---

## 1. Thème retro (win95) — desktop

**Statut : solide, visuellement fini.**

Fenêtres, bevels 3D, barre des tâches, menu démarrer, tray, dropdown langue : tout est cohérent
et fidèle. Rien de bloquant.

### QOL souhaitables (non bloquant)
- [ ] Redimensionnement des fenêtres (aujourd'hui : taille = contenu, non resizable)
- [ ] Snap / raccourcis clavier (Win+flèches, Alt+Tab, Échap pour fermer le menu démarrer)
- [ ] Icônes sur le bureau (double-clic pour lancer) — aujourd'hui tout passe par le menu démarrer
- [ ] Menu contextuel clic droit sur le bureau et sur les boutons de la taskbar
- [x] ~~Horloge = heure réelle~~ (c'était un compteur d'uptime)
- [x] ~~Restaurer les fenêtres ouvertes au reload~~ — la session est rejouée telle quelle
- [x] ~~Trancher sur l'effet CRT~~ — assets supprimés, récupérables dans git si l'envie revient

## 2. Mobile (les deux thèmes)

**Statut : les bugs connus sont corrigés, reste la validation sur vrai matériel.**

Tous ces points ont été corrigés et vérifiés en simulant le breakpoint — ce qui exerce le vrai
code (layout, menu, repli) mais **pas** un écran tactile ni une vraie rotation :
- [x] ~~Écran blanc en fermant/minimisant une fenêtre~~ — la machine à états rend l'état
      « visible mais pas monté » inexprimable
- [x] ~~Menu démarrer inaccessible~~ — le menu mobile liste les 10 programmes lançables, donc
      Personnalisation et le changement de thème sont joignables
- [x] ~~Passage desktop → mobile cassé~~ — la stratégie de layout est réappliquée au changement
      de media query : une seule fenêtre, un seul titre dans la barre
- [x] ~~Cibles tactiles trop petites~~ — sélecteur de langue à 36 px, titlebar à 40 px
- [x] ~~Débordements horizontaux~~ — le quiz passe en largeur fluide
- [x] ~~Pas de drag tactile~~ — Pointer Events + `setPointerCapture`

**Reste à faire, et ça demande un téléphone :**
- [ ] Recenser ce qui casse sur un vrai device (Android, iOS si possible)
- [ ] Franchissement du breakpoint en rotation réelle
- [ ] Dropdowns sous le clavier virtuel, comportement en paysage

## 3. Thème aero (win7) — desktop

**Statut : clairement pas fini.**

### Ce qui est fait
- Chrome des fenêtres : verre, bords arrondis, ombre, reflets diagonaux — bon rendu
- Boutons de titlebar (min/max/close) avec glow au survol et rouge Aero sur close — bon rendu
- Menu démarrer : deux colonnes, avatar, barre de recherche, bouton d'arrêt — bonne base
- Boutons / inputs / cartes (win7.css) — conformes
- Dropdown langue en verre

### Barre des tâches — ✅ faite (le gros morceau)
Flou de verre, horloge réelle (heure + date), bouton "Afficher le bureau", zone de notification
avec flyout de thème, glow de survol qui suit le curseur et prend la couleur de l'icône, orbe
Démarrer débordante, hauteurs unifiées. Les carreaux des fenêtres ouvertes rendaient vide à cause
d'un `background-image: none` mal placé — corrigé, et les trois états de la Superbar (minimisée /
ouverte / focus) sont maintenant distincts.

Écarts restants, tous optionnels :
- [ ] Vignettes Aero Peek au survol d'un bouton de tâche
- [ ] Groupement / empilement de fenêtres, épinglage
- [ ] Animations de minimisation / restauration

### Icônes — ✅ fait
Les 11 clés utiles sont mappées et livrées en 16/32/48. Provenance, choix discutables et procédure
de régénération dans **`ICONS.md`**.

### Autres manques aero
- [ ] Fenêtres inactives non différenciées (variables `--win-titlebar-inactive` définies, jamais utilisées)
- [ ] Menu démarrer : recherche `readonly`, "Tous les programmes" inerte, "Arrêter" ferme juste le menu
- [ ] Pas d'animations de minimisation/restauration

## 4. Thème aero (win7) — mobile

Même moteur de fenêtrage que le retro, donc les correctifs de la section 2 s'y appliquent.
À regarder de près lors de la passe sur vrai téléphone : le flou de verre coûte cher en GPU
sur mobile, ça mérite une mesure.

## 5. Contenu applicatif

| Programme | État |
|---|---|
| Diagrammes mécaniques (GearsSvg + GaugeCanvas) | Fonctionnel, c'est la pièce maîtresse |
| Convertisseurs carburant (MPG, prix, coût) | Fonctionnel |
| PNG → ICO | Fonctionnel |
| Quiz Pokémon | Fonctionnel |
| Panneau de config / Personnalisation | Fonctionnel (thème + fond d'écran) |
| Jeu de la vie | Fonctionnel — mode normal ; mode avancé (règles) à venir |
| Démineur | **Placeholder "Bientôt disponible"** |
| Tetris | **Placeholder "Bientôt disponible"** |

---

## Ordre d'attaque

Le plan d'exécution détaillé, avec les tâches numérotées et leur état d'avancement, vit dans
**`PLAN.md`**. Le détail technique, les caveats et les problèmes de conception sont dans
**`TECH_REVIEW.md`**.

## Journal

**21 août 2026** — Taskbar Aero (phase 3) : flou de verre, horloge réelle, bouton "Afficher le
bureau", zone de notification avec flyout de thème, glow de survol qui suit le curseur et prend la
couleur de l'icône, orbe Démarrer débordante. Correction du bug qui rendait les carreaux des
fenêtres ouvertes complètement vides. Hauteurs de taskbar unifiées (P1.1) et fallback mobile `home`
corrigé (§1). Ajout de la fenêtre de bienvenue du premier lancement.
**21 août 2026 (suite)** — Icônes Win7 (phase 4) : les 11 clés manquantes sont extraites des
ressources système Windows 7 et livrées en 16/32/48 (`ICONS.md` pour la provenance et le détail,
`scripts/` pour la régénération). Warn en dev sur icône manquante, qui a immédiatement révélé le
`video_16` absent en win95.
**21 août 2026 (suite 2)** — Passe de refactos : code mort supprimé (~900 lignes), barrels cassés
(le code splitting fonctionne enfin), registre de programmes avec chargement paresseux
(`+page.svelte` : 163 → 20 lignes), `titleKey` devient l'unique source du titre, boucles rAF
coupées quand la fenêtre est masquée (0 frame au lieu de ~16/s), source maps retirées de la prod.
Build : 5,3 → **4,3 Mo**.

**21 août 2026 (suite 3)** — Tout le reste de la dette. Machine à états des fenêtres (§8) :
`status` unique et une seule fonction de transition, ce qui fait tomber §1 et §3 mécaniquement.
Persistance versionnée (§23), menu mobile complet (§2), Pointer Events (§22), FOUC (§16), viewport
et `lang` (§17/§18), fallback `color()` (§21), poids des assets (§14), cibles tactiles,
débordements, 13 clés i18n mortes, z-index renormalisés, CI GitHub Actions.
**Les 25 caveats de `TECH_REVIEW.md` sont traités.** Build : 5,3 → **2,3 Mo**.
→ Prochain : validation **sur un vrai téléphone** (rien d'autre ne peut la remplacer), puis les
fonctionnalités — QOL desktop (phase 5) et les jeux restants (phase 7).

**22 août 2026** — Jeu de la vie (P7.1). Menu de mode, simulation avec vitesse réglable, dessin
au clic et au glissé façon Paint, grille adaptative et torique. La logique est dans `life.ts`,
avec la règle en paramètre : le mode avancé n'aura qu'à exposer une UI. Rendu identique dans les
deux thèmes, comme demandé.
Deux bugs attrapés à la mesure plutôt qu'à l'œil : `setPointerCapture` qui lève `NotFoundError`
et avortait le geste (corrigé aussi dans `AppWindow`), et un rattrapage d'horloge qui faisait
tourner la simulation à ~4 générations par frame après une suspension d'onglet.

**6 décembre 2026** — Migration vers `/win7/`. f12.suns.red devient un répertoire de projets :
l'app déménage dans `projects/win7/` du dépôt et est servie sous `/win7/` par le serveur .NET
commun. Aucun changement de design ni de fonctionnalité.
- `kit.paths.base = '/win7'`. Le seul chemin absolu était le favicon ; son `<link>` passe de
  `<svelte:head>` à `app.html` (`%sveltekit.assets%/favicon.svg`), seul moyen qu'il figure dans
  l'`index.html` publié avec `ssr = false`. Tout le reste passait déjà par des imports Vite.
- Clés de stockage préfixées `win7.` (`src/lib/storage.ts`) : `f12-theme`, `locale`,
  `f12-wallpaper`, `f12-windows`, `f12-first-run-done` → `win7.theme`, `win7.locale`,
  `win7.wallpaper`, `win7.windows`, `win7.first-run-done`. Migration au premier chargement dans
  le script inline d'`app.html` (avant les stores et avant le paint) : copie si la nouvelle clé
  manque, puis suppression de l'ancienne. Aucun cookie. SvelteKit écrit lui-même
  `sveltekit:snapshot` / `sveltekit:scroll` en sessionStorage, clés codées en dur dans le
  framework : non préfixables.
- Vérifié sous `bun run preview` dans Chrome : 0 requête en erreur, 0 requête hors `/win7/`,
  console propre, réglages et fenêtres conservés au rechargement, migration testée avec des
  anciennes clés.
- **Bug préexistant relevé, non corrigé** : en thème Aero, le fond d'écran choisi est perdu au
  rechargement (retour à « Aero »). `wallpaperState.init()` valide la clé sauvée contre la liste
  win95 (le thème n'est pas encore propagé au store), puis `setTheme('win7aero')` retombe sur le
  défaut *et l'écrit*. En Rétro, pas de souci.