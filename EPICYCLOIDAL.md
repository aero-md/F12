# Système Épicycloïdal SVG — Notes de progression

## Étape 1 : Profil des dents

### Objectif
Dessiner des dents d'engrenage réalistes (développante de cercle) avec :
- Flancs légèrement arrondis (courbes convexes)
- Apex pointu (arête vive au sommet)
- Intervalle entre dents ≈ épaisseur des dents (ratio ~50/50)

### Géométrie d'une dent

Chaque dent est définie entre deux cercles concentriques :
- **Cercle de pied** (`Rf`) : rayon à la base des dents (fond de denture)
- **Cercle primitif** (`Rp`) : rayon théorique d'engrènement — c'est là que deux engrenages se touchent
- **Cercle de tête** (`Ra`) : rayon à l'apex des dents

Relations standard :
- Module `m = Dp / Z` où `Dp = 2 * Rp` (diamètre primitif), `Z` = nombre de dents
- `Ra = Rp + m` (addendum = 1 module)
- `Rf = Rp - 1.25 * m` (dedendum = 1.25 module, pour laisser du jeu)

### Construction d'une dent en SVG (path)

Pour chaque dent `i` (angle central = `i * 2π/Z`), on trace :

```
     apex (arête vive)
      /\
     /  \        ← flancs courbes (arcs de cercle ou cubic bezier)
    /    \
   /      \
--┘        └--   ← fond de denture (arc sur Rf)
```

**Points clés par dent (dans le repère angulaire) :**

Le pas angulaire est `θstep = 2π / Z`.
L'épaisseur de dent sur le cercle primitif = environ la moitié du pas → `θtooth ≈ θstep / 2`.

Pour une dent centrée sur l'angle `θ` :

1. **P1** — pied gauche : sur `Rf`, angle `θ - θstep/2 + petit_offset`
2. **P2** — flanc gauche base : sur `Rf`, angle `θ - θtooth/2 - petit_offset`  
3. **P3** — apex gauche : sur `Ra`, angle `θ - apex_half_width`
4. **P4** — apex droit : sur `Ra`, angle `θ + apex_half_width` (très serré → arête)
5. **P5** — flanc droit base : sur `Rf`, angle `θ + θtooth/2 + petit_offset`
6. **P6** — pied droit : sur `Rf`, angle `θ + θstep/2 - petit_offset`

Les flancs (P2→P3 et P4→P5) sont des **courbes de Bézier cubiques** pour simuler la développante :
- Le point de contrôle côté base est tiré radialement vers l'extérieur
- Le point de contrôle côté apex est tiré tangentiellement

Le fond de denture (P6→P1 de la dent suivante) est un **arc** sur le cercle de pied.

### Paramètres retenus

| Engrenage | Dents (Z) | Module (m) | Rp       | Ra       | Rf         |
|-----------|-----------|------------|----------|----------|------------|
| Soleil    | 30        | calculé    | 30m / 2  | Rp + m   | Rp - 1.25m |
| Planète   | 23        | même m     | 23m / 2  | Rp + m   | Rp - 1.25m |

Le module doit être le même pour que les dents s'engrènent. On choisira `m` pour que les tailles soient visuellement bonnes dans le SVG (~3 à 4px).

### Conclusion étape 1
→ On dessine chaque dent avec 2 courbes de Bézier cubiques (flancs) + un segment quasi-pointu à l'apex + un arc de cercle pour le fond.  
→ Module commun `m`, même profil pour soleil et planètes, seul `Z` change.  
→ La fonction `gearPath(Z, m)` génèrera le path SVG complet.

---

## Étape 2 : Plan de placement et animation

### Configuration épicycloïdale

- **Soleil** (au centre) : Zs = 30 dents
- **4 Planètes** (autour du soleil) : Zp = 23 dents chacune
- **Pas de couronne** pour l'instant (on pourra l'ajouter plus tard)

### Calcul des positions

Module commun : `m = 3.5` (choisi pour un rendu ~300px de large total)

| Pièce    | Z  | Rp = Z * m / 2 | Ra = Rp + m | Rf = Rp - 1.25*m |
|----------|----|-----------------|-------------|-------------------|
| Soleil   | 30 | 52.5            | 56.0        | 48.125            |
| Planète  | 23 | 40.25           | 43.75       | 35.875            |

Distance soleil-planète (entre-axes) = `Rp_soleil + Rp_planète = 52.5 + 40.25 = 92.75`

Les 4 planètes sont placées à 90° d'intervalle autour du soleil :
- Planète 0 : angle  0° → position `(92.75, 0)` depuis le centre
- Planète 1 : angle 90° → position `(0, 92.75)`
- Planète 2 : angle 180° → position `(-92.75, 0)`
- Planète 3 : angle 270° → position `(0, -92.75)`

### Cinématique (porte-satellites fixe)

Le slider contrôle la vitesse angulaire du **soleil** : `ωs`.  
Les porte-satellites sont **fixes** (pas de révolution des planètes autour du soleil).

Relation d'engrènement soleil → planète :
```
ωp = -ωs × (Zs / Zp) = -ωs × (30 / 23)
```

Le signe `-` indique que la planète tourne en sens inverse du soleil.

### Synchronisation des dents (mesh)

Pour que les dents s'engrènent correctement, chaque planète a besoin d'un **offset angulaire initial** qui dépend de sa position autour du soleil.

Quand la planète `i` est positionnée à l'angle `φi = i × 90°` autour du soleil, l'offset de maillage est :
```
offset_planète_i = -φi × (Zs / Zp)
```

Cela garantit que les dents de chaque planète tombent dans les creux du soleil.

### Animation frame par frame

À chaque frame (dt en secondes) :
```
angleSoleil += vitesse × 60 × dt    (en degrés)
anglePlanète_i = -angleSoleil × (30/23) + offset_i
```

### Viewport SVG

Centre du système : `(cx, cy)` au milieu du SVG.  
Taille SVG : environ `2 × (entre-axes + Ra_planète + marge)` ≈ `2 × (92.75 + 43.75 + 20)` ≈ `313` → on prend `viewBox` de `350×350`, centré.

### Conclusion étape 2
→ 1 soleil central + 4 planètes à distance 92.75, espacées de 90°.  
→ Ratio de vitesse : `ωp = -ωs × 30/23`.  
→ Mesh offset pour chaque planète à position φ (formule corrigée) :
```
offset_planète_i = φ_i / Zp
```

Explication : avec Zs=30 et 4 planètes à 90°, il y a 7.5 dents soleil entre chaque planète. La formule `-φ×Zs/Zp` ne tient pas compte du déphasage dent/creux. La correction `φ/Zp` aligne correctement les dents/creux à chaque point de contact.

| Planète | φ    | Dents soleil à φ | Phase (0=dent, 0.5=creux) | Offset |
|---------|------|-----------------|---------------------------|--------|
| 0       | 0°   | 0.0             | 0                         | 0°     |
| 1       | 90°  | 7.5             | 0.5                       | 3.91°  |
| 2       | 180° | 15.0            | 0                         | 7.83°  |
| 3       | 270° | 22.5            | 0.5                       | 11.74° |  
→ Le slider contrôle `ωs` uniquement.

## Étape 3 : Implémentation

### Ce qui a été fait

- **`gearPath(Z, Rp, Ra, Rf)`** : génère un path SVG avec des dents en développante de cercle
  - Flancs : courbes de Bézier cubiques (convexes)
  - Apex : segment droit très court → arête vive
  - Fond de denture : arcs de cercle sur Rf
  - Ratio dent/espace ≈ 50/50 via `toothHalfAtPitch = step/4`

- **Disposition** : 1 soleil central + 4 planètes à 92.75px, espacées de 90°
- **Animation** : `requestAnimationFrame` avec delta-time
  - `sunAngle += speed * 60 * dt`
  - `planetRotation[i] = -sunAngle * (30/23) + meshOffset[i]`
- **Slider** : contrôle uniquement la vitesse du soleil
- **Styles** : classes CSS `.gear.sun`, `.gear.planet`, `.hub`, `.axis-line`

### Conclusion étape 3
→ Implémentation complète. Zéro erreur de compilation.  
→ Le train épicycloïdal tourne avec les bons ratios.  
→ Les mesh offsets assurent l'interlock des dents pour chaque planète.
