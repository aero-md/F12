# Progression — Système de thèmes Win95 / Win7 Aero

## Étapes

### 1. Système d'icônes par clef
- [x] Ajouter `iconKey` aux programmes au lieu d'emojis directs
- [x] Créer un mapping d'icônes par thème (`win95`, `win7aero`)
- [x] Chaque composant utilise `getIcon(iconKey)` pour obtenir l'icône du thème actif

### 2. Store de thème
- [x] Réécrire `src/lib/stores/theme.svelte.ts` — `'win95' | 'win7aero'`
- [x] Persistence localStorage
- [x] Setter `data-theme` sur `<html>`
- [x] Fonction `getIcon(key)` : résout l'icône en fonction du thème

### 3. Variables CSS & thème Win7 Aero
- [x] Garder les variables Win95 dans `[data-theme="win95"]`
- [x] Ajouter `[data-theme="win7aero"]` avec nouvelles variables
- [x] Effets Aero glass (backdrop-filter, transparence, flou)
- [x] Coins arrondis, dégradés, ombres portées

### 4. Fenêtres (Win95Window → DesktopWindow)
- [x] Titlebars: verre translucide en Win7 vs biseauté Win95
- [x] Boutons reduce/agrandir/fermer : style Win7 (rouges, hover coloré)
- [x] Corps de fenêtre adapté au thème
- [x] Rendu conditionnel SVG des boutons selon thème

### 5. Barre des tâches
- [x] Win7 : semi-transparente, noire/bleue, icônes lumineuses
- [x] Win95 : inchangée (gris #c0c0c0, 3D bevels)
- [x] Bouton démarrer Win7 (orbe circulaire)

### 6. Menu démarrer
- [x] Win7 : deux colonnes, avatar, séparation programmes/système
- [x] Win95 : inchangé (barre latérale bleue F12)

### 7. Fonds d'écran par thème
- [x] Wallpapers actuels → réservés au thème Win95
- [x] Ajouter fonds Win7 (architecture existante adaptée)
- [x] WallpaperPicker filtre par thème actif

### 8. Bouton de changement de thème
- [x] Ajout dans la system tray de la taskbar
- [x] Icône différente selon le thème actif

### 9. Intégration & polish
- [x] Vérifier que tous les composants enfants respectent le thème
- [x] `svelte-check` : 0 erreurs, 0 warnings
- [x] `bun run build` : build réussi
- [ ] Tester mobile
- [ ] Nettoyer le code mort
