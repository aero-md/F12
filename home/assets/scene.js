// Décor de l'accueil : un paysage en pixel art dans l'esprit d'un écran titre de
// jeu d'aventure 2D. Tout est dessiné ici, aucune image : chaque plan est une
// tuile horizontale générée une fois (graine fixe, donc toujours le même
// paysage), puis recopiée à sa propre vitesse — c'est la parallaxe.
//
// Deux canvas superposés : #sky (dégradé, étoiles, soleil, lune) et #land
// (nuages et plans de terrain). Séparés, parce que la teinte du jour et de la
// nuit se pose sur le terrain seul (source-atop), sans éteindre les étoiles.
//
// Le soleil et la lune s'attrapent à la souris et se traînent partout : de
// gauche à droite c'est l'heure, et le soleil tiré vers le bas fait la nuit.

(() => {
  'use strict';

  const sky = document.getElementById('sky');
  const land = document.getElementById('land');
  const skyCtx = sky.getContext('2d', { alpha: false });
  const ctx = land.getContext('2d');

  const TAU = Math.PI * 2;
  const W = 1024; // largeur d'une tuile, en pixels d'art

  // ---------- outils ----------

  /** Générateur pseudo-aléatoire à graine (mulberry32). */
  function rng(seed) {
    return () => {
      seed = (seed + 0x6d2b79f5) | 0;
      let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const clamp = (v, lo = 0, hi = 1) => Math.min(hi, Math.max(lo, v));
  const hex = (h) => {
    const n = parseInt(h.slice(1), 16);
    return [n >> 16, (n >> 8) & 255, n & 255];
  };
  const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];
  const css = (c, a = 1) => `rgba(${Math.round(c[0])},${Math.round(c[1])},${Math.round(c[2])},${a})`;

  /** Image de pixels, périodique en x : ce qui sort à droite rentre à gauche. */
  class Tile {
    constructor(w, h) {
      this.w = w;
      this.h = h;
      this.image = new ImageData(w, h);
      this.buf = new Uint32Array(this.image.data.buffer);
    }
    at(x, y) {
      return y * this.w + (((x % this.w) + this.w) % this.w);
    }
    set(x, y, c) {
      if (y < 0 || y >= this.h) return;
      this.buf[this.at(x, y)] = 0xff000000 | (c[2] << 16) | (c[1] << 8) | (c[0] & 255);
    }
    /** Mélange une couleur aux pixels déjà posés ; le vide reste vide. */
    tint(x, y, c, k) {
      if (y < 0 || y >= this.h) return;
      const v = this.buf[this.at(x, y)];
      if (v >>> 24) this.set(x, y, mix([v & 255, (v >> 8) & 255, (v >> 16) & 255], c, k));
    }
    canvas() {
      const cv = document.createElement('canvas');
      cv.width = this.w;
      cv.height = this.h;
      cv.getContext('2d').putImageData(this.image, 0, 0);
      return cv;
    }
  }

  /** Somme de sinus à harmoniques entières : une crête qui se raccorde. */
  function wave(r, parts) {
    const p = parts.map(([k, a]) => [(k * TAU) / W, a, r() * TAU]);
    return (x) => p.reduce((s, [k, a, ph]) => s + a * Math.sin(k * x + ph), 0);
  }

  /** Bruit de valeur lissé, périodique en x (cx doit diviser W). Rend 0…1. */
  function noise(r, cx, cy) {
    const cols = W / cx;
    const rows = 64;
    const g = Float32Array.from({ length: cols * rows }, r);
    const s = (t) => t * t * (3 - 2 * t);
    return (x, y) => {
      const fx = (((x % W) + W) % W) / cx;
      const fy = Math.abs(y) / cy;
      const ix = Math.floor(fx);
      const iy = Math.floor(fy);
      const u = s(fx - ix);
      const v = s(fy - iy);
      const at = (i, j) => g[(j % rows) * cols + (i % cols)];
      const a = at(ix, iy) + (at(ix + 1, iy) - at(ix, iy)) * u;
      const b = at(ix, iy + 1) + (at(ix + 1, iy + 1) - at(ix, iy + 1)) * u;
      return a + (b - a) * v;
    };
  }

  // ---------- éléments de paysage ----------

  /** Une chaîne de pics posée sur `base`, versant gauche au soleil. */
  function mountains(tile, r, { base, peaks, lit, dark, haze, hazeFrom }) {
    const list = peaks.map(([x, h, w]) => ({ x, h, w, s: r() * TAU }));
    const rough = wave(r, [[31, 0.9], [57, 0.7], [91, 0.6]]);
    const grain = noise(r, 16, 9);
    const fine = noise(r, 4, 3);
    const L = hex(lit);
    const D = hex(dark);
    const Z = hex(haze);
    for (let x = 0; x < W; x++) {
      let best = null;
      let bh = 0;
      let bd = 0;
      for (const p of list) {
        let d = x - p.x;
        d -= Math.round(d / W) * W;
        const a = 1 - Math.abs(d) / p.w;
        if (a <= 0) continue;
        const h = p.h * Math.pow(a, 1.3);
        if (h > bh) [bh, best, bd] = [h, p, d];
      }
      if (!best) continue;
      const top = Math.round(base - bh - rough(x) * clamp(bh / 20));
      const peakY = base - best.h;
      for (let y = top; y < tile.h; y++) {
        const down = y - peakY;
        // L'arête descend du sommet en serpentant : à gauche la lumière, à droite l'ombre.
        const edge = Math.sin(down * 0.13 + best.s) * (1 + down * 0.06) + (grain(x, y) - 0.5) * (4 + down * 0.22) + down * 0.05;
        let k = bd < edge ? 0 : 1;
        if (fine(x * 2, y) > 0.74) k = k ? 0.45 : 0.4;
        let c = mix(L, D, k);
        if (y - top < 2 && bd < 0) c = mix(c, [255, 255, 255], 0.14);
        tile.set(x, y, mix(c, Z, Math.round(clamp((y - hazeFrom) / (base - hazeFrom) + (grain(x + 300, y) - 0.5) * 0.3) * 7) / 7));
      }
    }
  }

  /** Un vallon : crête, dégradé par aplats, taches de lumière. Rend yAt(x). */
  function hill(tile, r, { y, ridge, top, bottom, depth, rim, patch = 0.6 }) {
    const line = wave(r, ridge);
    const n = noise(r, 64, 18);
    const m = noise(r, 128, 22);
    const A = hex(top);
    const B = hex(bottom);
    const R = hex(rim);
    const yAt = (x) => Math.round(y - line(x));
    for (let x = 0; x < W; x++) {
      const y0 = yAt(x);
      for (let yy = y0; yy < tile.h; yy++) {
        const d = yy - y0;
        const t = clamp(d / depth + (n(x, yy) - 0.5) * 0.45);
        let c = mix(A, B, Math.round(t * 6) / 6);
        if (d > 3 && m(x, yy - y0 * 0.4) > patch) c = mix(c, R, 0.3);
        if (d < 2) c = mix(c, R, d ? 0.35 : 0.7);
        tile.set(x, yy, c);
      }
    }
    return yAt;
  }

  /** Ombre portée d'un arbre, couchée vers la gauche. */
  function shadow(tile, cx, base, h, color) {
    const rx = h * 0.34;
    const ry = Math.max(2, h * 0.06);
    for (let j = -ry; j <= ry; j++)
      for (let i = -rx; i <= rx; i++)
        if ((i / rx) ** 2 + (j / ry) ** 2 <= 1) tile.tint(Math.round(cx - rx * 0.7 + i - j * 2), Math.round(base + ry * 0.7 + j), color, 0.5);
  }

  /** Un sapin en pixels : étages dentelés, éclairé par la gauche. */
  function pine(tile, r, cx, base, h, pal) {
    const [deep, darkC, midC, lightC] = pal;
    const tiers = Math.max(3, Math.round(3 + h / 14));
    const max = h * (0.19 + r() * 0.04) + 1;
    const trunk = Math.max(1, Math.round(h * 0.05));
    const tw = Math.max(1, Math.round(h * 0.035));
    for (let y = -2; y < trunk; y++) for (let x = -tw; x <= tw; x++) tile.set(cx + x, base - trunk + y, deep);

    const bh = h - trunk;
    for (let y = 0; y < bh; y++) {
      const t = y / bh;
      const step = t * tiers;
      const f = step - Math.floor(step); // 0 en haut d'un étage, 1 à son bord
      // Largeur nulle au sommet, et dentelure qui ne s'ouvre qu'ensuite : la
      // cime est une pointe d'un pixel, pas un plateau.
      const jag = 1.2 * clamp((t - 0.04) / 0.14);
      const hw = max * Math.pow(t, 0.9) * (0.7 + 0.3 * f);
      const l = Math.round(hw + r() * jag);
      const rr = Math.round(hw + r() * jag);
      for (let x = -l; x <= rr; x++) {
        const rel = x / (hw + 0.5);
        // Les rameaux retombent : la dentelure d'un étage suit l'écart au tronc.
        const g = (f + Math.abs(rel) * 0.55) % 1;
        const s = 0.5 - rel * 0.34 + (g - 0.45) * 0.5 + (r() - 0.5) * 0.5;
        const edge = x === -l || x === rr || y === 0;
        const c = h > 16 && edge ? (x < 0 ? darkC : deep) : s < 0.22 ? deep : s < 0.52 ? darkC : s < 0.86 ? midC : lightC;
        tile.set(cx + x, base - trunk - bh + y, c);
      }
    }
  }

  /** Sème des bosquets : `groups` touffes de sapins, posées sous la crête `yAt`. */
  function forest(tile, r, yAt, { groups, size, h, spread, down, pal, shade }) {
    const trees = [];
    for (let i = 0; i < groups; i++) {
      const gx = Math.round(((i + 0.15 + r() * 0.7) / groups) * W);
      const gd = r() * down;
      const n = size[0] + Math.floor(r() * (size[1] - size[0] + 1));
      for (let k = 0; k < n; k++) {
        const x = Math.round(gx + (r() - 0.5) * spread * n);
        trees.push({ x, y: yAt(x) + 2 + Math.round(gd + r() * spread * 0.4), h: Math.round(h[0] + (h[1] - h[0]) * r()) });
      }
    }
    trees.sort((a, b) => a.y - b.y);
    if (shade) for (const t of trees) shadow(tile, t.x, t.y, t.h, hex(shade));
    const p = pal.map(hex);
    for (const t of trees) pine(tile, r, t.x, t.y, t.h, p);
  }

  /** Brins d'herbe le long d'une crête. */
  function grass(tile, r, yAt, colors) {
    const p = colors.map(hex);
    for (let x = 0; x < W; x++) {
      if (r() < 0.45) continue;
      const n = 1 + Math.floor(r() * r() * 5);
      const c = p[Math.floor(r() * p.length)];
      for (let k = 0; k < n; k++) tile.set(x, yAt(x) - k, c);
    }
  }

  /**
   * Un nuage d'un seul tenant : des boules tirées au sort dessinent la
   * silhouette, puis l'intérieur est rempli et ombré d'un bloc.
   */
  function cloud(r) {
    const w = 46 + Math.floor(r() * 56);
    const h = Math.round(w * (0.26 + r() * 0.1));
    const floor = Math.round(h * 0.8);
    const blobs = [];
    const n = 13 + Math.floor(r() * 6);
    for (let i = 0; i < n; i++) {
      const u = 0.1 + (0.8 * (i + r())) / n;
      const arch = Math.sin(u * Math.PI) ** 1.4;
      blobs.push([u * w, h * 0.72 - arch * h * 0.5 * r(), h * (0.06 + 0.2 * arch * (0.6 + r() * 0.5))]);
    }

    // Silhouette : -1 dans le vide, sinon la lumière reçue (0…1).
    const lum = new Float32Array(w * h).fill(-1);
    const grain = new Float32Array(w * h);
    for (let x = 1; x < w - 1; x++) {
      for (let y = 0; y < h; y++) {
        let l = -1;
        for (const [bx, by, br] of blobs) {
          const d = Math.hypot(x - bx, y - by) / br;
          // Chaque boule est éclairée par le dessus, la plus claire l'emporte.
          if (d < 1) l = Math.max(l, 0.62 - ((y - by) / br) * 0.38 - d * 0.1);
        }
        // Base effilée : deux pointes plates à gauche et à droite.
        const u = Math.abs(x / w - 0.5) * 2;
        if (l < 0 && Math.abs(y - h * 0.76) < (1 - u) * h * 0.16 + Math.sin(x * 0.9) * 0.8) l = 0.4;
        if (l < 0) continue;
        lum[y * w + x] = l;
        grain[y * w + x] = (r() - 0.5) * 0.06;
      }
    }

    // Le corps : on comble les creux entre deux boules d'une même rangée, puis
    // chaque colonne de son sommet à la base. Ni trou, ni boule qui flotte.
    const gap = Math.round(w * 0.1);
    for (let y = 0; y < floor; y++) {
      let prev = -1;
      for (let x = 0; x < w; x++) {
        if (lum[y * w + x] < 0) continue;
        if (prev >= 0 && x - prev <= gap) for (let k = prev + 1; k < x; k++) lum[y * w + k] = 0.5;
        prev = x;
      }
    }
    const tops = new Int16Array(w).fill(h);
    for (let x = 0; x < w; x++) {
      for (let y = 0; y < h; y++) {
        if (lum[y * w + x] >= 0) tops[x] = Math.min(tops[x], y);
        else if (y > tops[x] && y < floor) lum[y * w + x] = 0.5;
      }
    }

    // Seul le bloc principal reste, les miettes détachées sautent.
    const keep = new Uint8Array(w * h);
    const stack = [Math.round(h * 0.74) * w + (w >> 1)];
    while (stack.length) {
      const k = stack.pop();
      if (keep[k] || lum[k] < 0) continue;
      keep[k] = 1;
      const x = k % w;
      if (x > 0) stack.push(k - 1);
      if (x < w - 1) stack.push(k + 1);
      if (k >= w) stack.push(k - w);
      if (k + w < w * h) stack.push(k + w);
    }

    // Ombrage : le volume d'ensemble (clair au sommet, gris à la base) domine,
    // les boules ne font que le moduler — sinon chacune se lit comme une tache.
    const tile = new Tile(w, h);
    const ramp = ['#ffffff', '#f1f4fc', '#dbe1f1', '#c1c9e2', '#a7b0d2'].map(hex);
    for (let k = 0; k < w * h; k++) {
      if (!keep[k]) continue;
      const x = k % w;
      const y = Math.floor(k / w);
      const deep = clamp((y - tops[x]) / Math.max(4, floor - tops[x]));
      const body = 1 - 0.28 * deep - 0.36 * (y / h) ** 2;
      const v = clamp(body * 0.72 + lum[k] * 0.36 + grain[k]);
      tile.set(x, y, ramp[Math.min(4, Math.floor((1 - v) * 7.5))]);
    }
    return tile.canvas();
  }
  // ---------- les plans, du plus lointain au plus proche ----------

  // `f` : hauteur de la ligne `anchor` à l'écran (fraction). `speed` : px CSS/s
  // à l'échelle 3. `floor` : couleur qui prolonge la tuile jusqu'en bas.
  function buildLayers() {
    const layers = [];
    const add = (o, tile) => layers.push({ ...o, h: tile.h, cv: tile.canvas() });

    {
      const r = rng(1207);
      const t = new Tile(W, 220);
      mountains(t, r, {
        base: 190, hazeFrom: 96, lit: '#78aae6', dark: '#6297d8', haze: '#8cc4ee',
        peaks: [[70, 138, 150], [196, 74, 90], [330, 104, 150], [452, 152, 160], [566, 70, 110], [668, 96, 130], [806, 146, 165], [930, 82, 120], [620, 40, 260], [160, 46, 260], [920, 40, 260], [390, 40, 220]],
      });
      add({ f: 0.47, anchor: 184, speed: 5, floor: '#8cc4ee' }, t);
    }
    {
      const r = rng(88);
      const t = new Tile(W, 270);
      mountains(t, r, {
        base: 112, hazeFrom: 34, lit: '#58a6bd', dark: '#4791ad', haze: '#5cb9c4',
        peaks: [[150, 92, 105], [236, 42, 80], [420, 34, 120], [600, 66, 100], [690, 98, 110], [780, 40, 90], [950, 46, 110]],
      });
      const far = ['#34808f', '#3a8998', '#4194a0', '#4a9ea8'];
      let y = hill(t, r, { y: 112, ridge: [[2, 3], [5, 2]], top: '#5cbcc4', bottom: '#4aa8b8', depth: 26, rim: '#7fd3d3' });
      forest(t, r, y, { groups: 26, size: [2, 6], h: [4, 9], spread: 7, down: 12, pal: far });
      y = hill(t, r, { y: 138, ridge: [[2, 6], [3, 5], [7, 2]], top: '#52b1ba', bottom: '#3f98ac', depth: 40, rim: '#74cbcd' });
      forest(t, r, y, { groups: 14, size: [2, 5], h: [7, 14], spread: 8, down: 16, pal: far });
      hill(t, r, { y: 172, ridge: [[2, 9], [3, 6]], top: '#4aa7b0', bottom: '#388ea2', depth: 46, rim: '#68c0c4' });
      add({ f: 0.475, anchor: 112, speed: 10, floor: '#388ea2' }, t);
    }
    {
      const r = rng(402);
      const t = new Tile(W, 230);
      const pal = ['#215f6b', '#276b75', '#2f787d', '#398686'];
      let y = hill(t, r, { y: 50, ridge: [[1, 9], [2, 8], [5, 2]], top: '#44a49f', bottom: '#318796', depth: 50, rim: '#62bfae' });
      forest(t, r, y, { groups: 12, size: [2, 6], h: [11, 24], spread: 10, down: 18, pal, shade: '#256c7c' });
      y = hill(t, r, { y: 92, ridge: [[2, 10], [3, 7]], top: '#3b9691', bottom: '#2b788a', depth: 56, rim: '#56b0a0' });
      forest(t, r, y, { groups: 8, size: [1, 4], h: [16, 32], spread: 12, down: 20, pal, shade: '#205f72' });
      add({ f: 0.61, anchor: 50, speed: 18, floor: '#2b788a' }, t);
    }
    {
      const r = rng(3131);
      const t = new Tile(W, 260);
      const pal = ['#15474a', '#1b5552', '#22645a', '#2d7564'];
      let y = hill(t, r, { y: 80, ridge: [[1, 10], [3, 8], [4, 4]], top: '#38957c', bottom: '#266f78', depth: 60, rim: '#56b184' });
      forest(t, r, y, { groups: 11, size: [2, 5], h: [26, 56], spread: 15, down: 22, pal, shade: '#1d5a60' });
      hill(t, r, { y: 136, ridge: [[2, 9], [3, 6]], top: '#318871', bottom: '#225f68', depth: 60, rim: '#4ba37b' });
      add({ f: 0.735, anchor: 80, speed: 31, floor: '#225f68' }, t);
    }
    {
      const r = rng(777);
      const t = new Tile(W, 400);
      const pal = ['#0e2a1a', '#173c22', '#22502b', '#336a35'];
      let y = hill(t, r, { y: 200, ridge: [[1, 8], [2, 9], [5, 3]], top: '#5f9e3c', bottom: '#416f2c', depth: 70, rim: '#8cc152', patch: 0.57 });
      grass(t, r, y, ['#7db548', '#6aa640', '#8cc152', '#4f8a34']);
      forest(t, r, y, { groups: 6, size: [1, 3], h: [34, 74], spread: 34, down: 14, pal, shade: '#2c5524' });
      y = hill(t, r, { y: 236, ridge: [[2, 8], [3, 5], [7, 2]], top: '#569338', bottom: '#335e28', depth: 60, rim: '#7fb64a', patch: 0.57 });
      grass(t, r, y, ['#72aa42', '#5f993a', '#7fb64a', '#467d30']);
      forest(t, r, y, { groups: 4, size: [1, 3], h: [78, 158], spread: 52, down: 26, pal, shade: '#254a20' });
      add({ f: 0.88, anchor: 200, speed: 54, floor: '#335e28' }, t);
    }
    return layers;
  }

  // ---------- nuages ----------

  // `slot` : devant quel plan le nuage passe (0 = derrière les montagnes).
  function buildClouds() {
    const r = rng(2026);
    const art = Array.from({ length: 7 }, () => cloud(r));
    const put = (slot, n, y0, y1, scale, speed) =>
      Array.from({ length: n }, (_, i) => ({
        slot,
        cv: art[Math.floor(r() * art.length)],
        x: (i + r() * 0.7) / n,
        y: y0 + (y1 - y0) * r(),
        scale,
        speed: speed * (0.8 + r() * 0.5),
      }));
    return [...put(0, 5, 0.03, 0.26, 1, 7), ...put(1, 3, 0.1, 0.38, 1, 13), ...put(2, 3, 0.28, 0.48, 1, 22), ...put(3, 1, 0.5, 0.56, 1, 34)];
  }

  // ---------- heure ----------

  // Une journée complète : le soleil traverse l'écran de 0 à NIGHT_AT, la lune
  // de NIGHT_AT à 1. Le jour et la nuit ne dépendent que de la hauteur du
  // soleil : le tirer sous l'horizon à midi fait tomber la nuit.
  const CYCLE_S = 150;
  const NIGHT_AT = 0.62;

  // Hauteurs, en fraction d'écran depuis le haut.
  const ARC_LOW = 0.32; // aux deux bouts de la course
  const ARC_TOP = 0.07; // au milieu
  const FULL_DAY = 0.17; // au-dessus : plein jour
  const FULL_NIGHT = 0.58; // au-dessous : nuit noire

  // tint, k : voile posé sur le terrain (couleur, opacité).
  const sheet = (top, low, tint, k, stars) => ({ top: hex(top), low: hex(low), tint: hex(tint), k, stars });
  const DAY = sheet('#2a35e8', '#86b4ff', '#ffc890', 0, 0);
  const DAWN = sheet('#4a3fae', '#ffab7c', '#ff8a4a', 0.28, 0.1);
  const DUSK = sheet('#3a2ea6', '#ff8a5c', '#e2542e', 0.3, 0.1);
  const NIGHT = sheet('#070826', '#1d2a68', '#0a0e3a', 0.64, 1);

  const blend = (a, b, u) => ({
    top: mix(a.top, b.top, u),
    low: mix(a.low, b.low, u),
    tint: mix(a.tint, b.tint, u),
    k: a.k + (b.k - a.k) * u,
    stars: a.stars + (b.stars - a.stars) * u,
  });

  const ease = (t) => t * t * (3 - 2 * t);
  const arc = (u) => ARC_LOW - Math.sin(u * Math.PI) * (ARC_LOW - ARC_TOP);

  /** Astre du moment : lequel, son avancée (0…1) et sa hauteur (fraction d'écran). */
  function body() {
    const night = day >= NIGHT_AT;
    const u = night ? (day - NIGHT_AT) / (1 - NIGHT_AT) : day / NIGHT_AT;
    const y = arc(u) + lift;
    return { night, u, y, px: (-0.08 + u * 1.16) * view.w, py: y * view.h };
  }

  function light() {
    const b = body();
    // Lueur d'horizon : aube à gauche, crépuscule à droite.
    if (b.night) {
      if (b.u < 0.12) return blend(DUSK, NIGHT, ease(b.u / 0.12));
      if (b.u > 0.88) return blend(NIGHT, DAWN, ease((b.u - 0.88) / 0.12));
      return NIGHT;
    }
    const glow = blend(DAWN, DUSK, ease(clamp((b.u - 0.35) / 0.3)));
    if (b.y <= ARC_LOW) return blend(DAY, glow, ease(clamp((b.y - FULL_DAY) / (ARC_LOW - FULL_DAY))));
    return blend(glow, NIGHT, ease(clamp((b.y - ARC_LOW) / (FULL_NIGHT - ARC_LOW))));
  }
  function sunSprite() {
    const t = new Tile(22, 22);
    const c = ['#fffbe0', '#fff2a8', '#ffe06a', '#f7c244'].map(hex);
    for (let y = 0; y < 22; y++)
      for (let x = 0; x < 22; x++) {
        const d = Math.hypot(x - 10.5, y - 10.5);
        if (d < 10.4) t.set(x, y, c[d < 5.5 ? 0 : d < 7.6 ? 1 : d < 9.2 ? 2 : 3]);
      }
    return t.canvas();
  }

  function moonSprite() {
    const t = new Tile(20, 20);
    const pits = [[6, 7, 2.4], [12, 5, 1.6], [13, 12, 2.8], [7, 14, 1.7], [10, 9, 1.1]];
    for (let y = 0; y < 20; y++)
      for (let x = 0; x < 20; x++) {
        const d = Math.hypot(x - 9.5, y - 9.5);
        if (d >= 9.5) continue;
        let c = mix(hex('#f2f4ff'), hex('#a9b1d6'), clamp((x + y - 12) / 22));
        for (const [px, py, pr] of pits) if (Math.hypot(x - px, y - py) < pr) c = mix(c, hex('#8088b4'), 0.55);
        t.set(x, y, c.map(Math.round));
      }
    return t.canvas();
  }

  // ---------- rendu ----------

  const view = { w: 0, h: 0, dpr: 1, s: 1 }; // s : pixels d'écran par pixel d'art
  const still = matchMedia('(prefers-reduced-motion: reduce)');
  const layers = buildLayers();
  const clouds = buildClouds();
  const sun = sunSprite();
  const moon = moonSprite();
  const stars = (() => {
    const r = rng(5);
    return Array.from({ length: 150 }, () => [r(), r() * 0.62, r() < 0.14 ? 2 : 1, r() * TAU, 0.6 + r() * 1.6]);
  })();

  let cam = 40; // secondes de défilement
  let day = 0.17; // heure, 0…1
  let lift = 0; // écart vertical de l'astre à sa course, fraction d'écran (> 0 : plus bas)
  let grabbed = false;
  let back = null; // retour à la course après un lâcher : { from, dur, t }

  function resize() {
    // La boîte CSS et non innerHeight : en lvh, elle ne bouge pas quand la barre
    // d'adresse d'un mobile se replie.
    const { clientWidth: cw, clientHeight: ch } = land;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    if (cw === view.w && ch === view.h && dpr === view.dpr) return;
    Object.assign(view, { w: cw, h: ch, dpr });
    // Échelle entière en pixels d'écran : des pixels d'art tous égaux.
    view.s = Math.max(1, Math.round(clamp(Math.round(view.h / 360), 2, 6) * view.dpr));
    for (const cv of [sky, land]) {
      cv.width = Math.round(view.w * view.dpr);
      cv.height = Math.round(view.h * view.dpr);
    }
    ctx.imageSmoothingEnabled = false;
    skyCtx.imageSmoothingEnabled = false;
    draw();
  }

  function drawSky(L) {
    const { width: w, height: h } = sky;
    const s = view.s;
    const g = skyCtx.createLinearGradient(0, 0, 0, h * 0.52);
    g.addColorStop(0, css(L.top));
    g.addColorStop(1, css(L.low));
    skyCtx.fillStyle = g;
    skyCtx.fillRect(0, 0, w, h);

    if (L.stars > 0.01) {
      skyCtx.fillStyle = '#eef0ff';
      for (const [x, y, size, ph, sp] of stars) {
        skyCtx.globalAlpha = L.stars * (0.55 + 0.45 * Math.sin(cam * sp + ph));
        skyCtx.fillRect(Math.round(x * w), Math.round(y * h), size * Math.max(1, s >> 1), size * Math.max(1, s >> 1));
      }
      skyCtx.globalAlpha = 1;
    }

    const b = body();
    const bx = b.px * view.dpr;
    const by = b.py * view.dpr;
    const art = b.night ? moon : sun;
    const glow = (b.night ? 24 : 44) * s;
    const halo = skyCtx.createRadialGradient(bx, by, art.width * 0.4 * s, bx, by, glow);
    halo.addColorStop(0, b.night ? 'rgba(200,210,255,.3)' : 'rgba(255,240,170,.65)');
    halo.addColorStop(1, b.night ? 'rgba(200,210,255,0)' : 'rgba(255,240,170,0)');
    skyCtx.fillStyle = halo;
    skyCtx.fillRect(bx - glow, by - glow, glow * 2, glow * 2);
    const bw = art.width * s;
    skyCtx.drawImage(art, Math.round(bx - bw / 2), Math.round(by - bw / 2), bw, bw);
  }

  function drawClouds(slot) {
    const { width: w, height: h } = land;
    const s = view.s;
    for (const c of clouds) {
      if (c.slot !== slot) continue;
      const cw = c.cv.width * s;
      const span = Math.max(w, 1280 * view.dpr) + cw * 2;
      const x = (((c.x * span - cam * c.speed * view.dpr) % span) + span) % span;
      ctx.drawImage(c.cv, Math.round(x - cw), Math.round(c.y * h), cw, c.cv.height * s);
    }
  }

  function draw() {
    const { width: w, height: h } = land;
    const s = view.s;
    const L = light();
    drawSky(L);

    ctx.clearRect(0, 0, w, h);
    layers.forEach((l, i) => {
      drawClouds(i);
      const tw = W * s;
      const y = Math.round(l.f * h - l.anchor * s);
      for (let x = -Math.round((cam * l.speed * s) / 3) % tw; x < w; x += tw) ctx.drawImage(l.cv, x, y, tw, l.h * s);
      const end = y + l.h * s;
      if (end < h) {
        ctx.fillStyle = l.floor;
        ctx.fillRect(0, end, w, h - end);
      }
    });

    if (L.k > 0.005) {
      ctx.globalCompositeOperation = 'source-atop';
      ctx.fillStyle = css(L.tint, L.k);
      ctx.fillRect(0, 0, w, h);
      ctx.globalCompositeOperation = 'source-over';
    }
  }

  let last = 0;
  let raf = 0;
  function tick(now) {
    raf = requestAnimationFrame(tick);
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    cam += dt;
    if (!grabbed) day = (day + dt / CYCLE_S) % 1;
    if (back) {
      back.t = Math.min(1, back.t + dt / back.dur);
      lift = back.from * (1 - back.t) ** 3;
      if (back.t === 1) back = null;
    }
    draw();
  }

  function start() {
    cancelAnimationFrame(raf);
    last = 0;
    if (still.matches) draw();
    else raf = requestAnimationFrame(tick);
  }

  // ---------- attraper l'astre ----------

  // Il suit le pointeur partout : l'abscisse donne l'heure, l'ordonnée l'écarte
  // de sa course. Lâché, il y remonte d'un trait.
  const page = document.documentElement;

  const overBody = (e) => {
    if (e.target.closest?.('a, button, .panel')) return false;
    const b = body();
    return Math.hypot(e.clientX - b.px, e.clientY - b.py) < (14 * view.s) / view.dpr + 6;
  };

  function release() {
    if (!grabbed) return;
    grabbed = false;
    page.classList.remove('is-grabbing');
    page.style.cursor = '';
    if (still.matches) {
      lift = 0;
      draw();
    } else {
      // Plus il est loin, plus c'est long, sans jamais dépasser 1,5 s.
      back = { from: lift, dur: clamp(0.5 + Math.abs(lift) * 1.2, 0.5, 1.5), t: 0 };
    }
  }

  addEventListener('pointerdown', (e) => {
    if (e.pointerType !== 'mouse' || e.button !== 0 || !overBody(e)) return;
    grabbed = true;
    back = null;
    e.preventDefault();
    page.classList.add('is-grabbing');
    page.style.cursor = 'grabbing';
  });
  addEventListener('pointermove', (e) => {
    if (!grabbed) {
      if (e.pointerType === 'mouse') page.style.cursor = overBody(e) ? 'grab' : '';
      return;
    }
    const u = clamp((e.clientX / view.w + 0.08) / 1.16, 0, 0.999);
    day = day >= NIGHT_AT ? NIGHT_AT + u * (1 - NIGHT_AT) : u * NIGHT_AT;
    lift = e.clientY / view.h - arc(u);
    if (still.matches) draw();
  });
  for (const type of ['pointerup', 'pointercancel', 'blur']) addEventListener(type, release);
  addEventListener('resize', resize);
  still.addEventListener('change', start);
  resize();
  start();
})();
