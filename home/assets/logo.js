// Le titre « F12 » de l'accueil, dessiné en pixels : un F de terre, un 1 de
// bois, un 2 de pierre, pris dans une gangue d'herbe. Généré une fois (graine
// fixe) puis agrandi dans le canvas ; le balancement est en CSS (home.css).

(() => {
  'use strict';

  const out = document.getElementById('logo');
  const W = 156;
  const H = 84;
  const UP = 8; // agrandissement du bitmap : assez pour rester net incliné

  let seed = 1200;
  const r = () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const pick = (a) => a[Math.floor(r() * a.length)];

  // ---------- lettres ----------

  // Chacune est tracée seule, puis lue comme un masque : 1, 2, 3 selon la lettre.
  const shapes = [
    (c) => {
      c.beginPath();
      [[16, 18], [53, 16], [55, 31], [33, 33], [33, 39], [48, 38], [48, 51], [33, 52], [34, 71], [16, 72]].forEach(([x, y]) => c.lineTo(x, y));
      c.fill();
    },
    (c) => {
      c.beginPath();
      [[62, 31], [75, 17], [87, 17], [87, 58], [95, 58], [95, 72], [63, 73], [63, 59], [71, 58], [71, 38], [64, 41]].forEach(([x, y]) => c.lineTo(x, y));
      c.fill();
    },
    (c) => {
      c.lineWidth = 15;
      c.lineJoin = 'round';
      c.beginPath();
      c.moveTo(108, 33);
      c.bezierCurveTo(110, 21, 133, 20, 133, 34);
      c.bezierCurveTo(133, 44, 120, 51, 111, 63);
      c.stroke();
      c.beginPath();
      [[103, 71], [104, 60], [116, 57], [141, 57], [142, 71]].forEach(([x, y]) => c.lineTo(x, y));
      c.fill();
    },
  ];

  const mask = new Uint8Array(W * H);
  const pen = document.createElement('canvas');
  pen.width = W;
  pen.height = H;
  const c = pen.getContext('2d', { willReadFrequently: true });
  shapes.forEach((shape, i) => {
    c.clearRect(0, 0, W, H);
    shape(c);
    const d = c.getImageData(0, 0, W, H).data;
    for (let k = 0; k < W * H; k++) if (d[k * 4 + 3] > 127) mask[k] = i + 1;
  });
  const at = (x, y) => (x < 0 || y < 0 || x >= W || y >= H ? 0 : mask[y * W + x]);

  /** Distance au plus proche pixel d'un autre camp (dedans/dehors), bornée à 9. */
  function dist(x, y, inside) {
    let best = 9;
    for (let j = -9; j <= 9; j++)
      for (let i = -9; i <= 9; i++) if (!!at(x + i, y + j) !== inside) best = Math.min(best, Math.hypot(i, j));
    return best;
  }

  // ---------- couleurs ----------

  const px = new Map(); // "x,y" → couleur ; le dernier posé gagne
  const put = (x, y, color) => px.set(`${x},${y}`, color);

  const GRASS = ['#1c9a4a', '#22ad52', '#2bc25f', '#1c9a4a', '#22ad52'];

  function dirt(x, y) {
    const n = r();
    return n < 0.1 ? '#6b4429' : n < 0.2 ? '#b98459' : n < 0.23 ? '#d3a274' : (x * 7 + y * 13) % 11 < 2 ? '#86583a' : '#976744';
  }
  function wood(x, y) {
    // Planches debout, veinées dans leur longueur, nœud de temps en temps.
    const plank = Math.floor(x / 6);
    const u = x % 6;
    if (u === 0) return '#5a3719';
    if (u === 1) return '#d7a264';
    if ((y * 5 + plank * 37) % 61 < 2 && u > 2 && u < 5) return '#6d4322';
    return (u + plank + Math.floor(y / 9)) % 3 === 0 && r() < 0.8 ? '#9c693c' : '#b78049';
  }
  function stone(x, y) {
    const row = Math.floor(y / 8);
    const u = (x + (row % 2) * 6) % 12;
    if (y % 8 === 0 || u === 0) return '#4c4f5c';
    if (y % 8 === 1 || u === 1) return '#b4b8c6';
    return r() < 0.14 ? '#767a8a' : r() < 0.1 ? '#a3a7b6' : '#8b8f9f';
  }

  // ---------- gangue d'herbe, puis lettres ----------

  const edge = new Float32Array(W * H);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++)
      edge[y * W + x] = 6.4 + Math.sin(x * 0.55 + y * 0.2) * 0.6 + Math.sin(y * 0.7 - x * 0.25) * 0.6 + (r() - 0.5) * 1.3;

  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (at(x, y)) continue;
      const d = dist(x, y, false);
      const e = edge[y * W + x];
      if (d < e) put(x, y, d > e - 1.6 ? '#0f7436' : d < 2.2 ? '#127a3a' : pick(GRASS));
    }

  // Liseré presque noir autour de tout, en dernier contour.
  const ring = (color) => {
    const add = [];
    for (const k of px.keys()) {
      const [x, y] = k.split(',').map(Number);
      for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const n = `${x + i},${y + j}`;
        if (!px.has(n) && !at(x + i, y + j)) add.push(n);
      }
    }
    for (const n of add) px.set(n, color);
  };

  // Brins et fleurs sur le dessus, avant le liseré qui les cerne.
  for (let x = 8; x < W - 8; x++) {
    let y = 0;
    while (y < H && !px.has(`${x},${y}`)) y++;
    if (y >= 36 || r() > 0.2) continue;
    const n = 2 + Math.floor(r() * 4);
    const lean = r() < 0.5 ? -1 : 1;
    for (let k = 1; k <= n; k++) put(x + (k > 2 ? lean : 0), y - k, pick(['#2bc25f', '#22ad52']));
    if (n >= 4 && r() < 0.75) {
      const f = pick(['#ff5a6e', '#ffd84a', '#ffffff', '#b98bff']);
      const fx = x + lean;
      const fy = y - n - 1;
      for (const [i, j] of [[0, -1], [-1, 0], [1, 0], [0, 1]]) put(fx + i, fy + j, f);
      put(fx, fy, '#f7a928');
    }
  }
  // Lianes qui pendent sous la gangue.
  for (let x = 10; x < W - 10; x += 1) {
    let y = H - 1;
    while (y > 0 && !px.has(`${x},${y}`)) y--;
    if (y < 60 || r() > 0.09) continue;
    const n = 2 + Math.floor(r() * 4);
    for (let k = 1; k <= n; k++) put(x, y + k, k % 2 ? '#1c9a4a' : '#0f7436');
  }
  ring('#06351a');

  const fills = [dirt, wood, stone];
  const rims = ['#2b170b', '#2b190a', '#1e2029'];
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const m = at(x, y);
      if (!m) continue;
      const d = dist(x, y, true);
      let color = d < 2.1 ? rims[m - 1] : fills[m - 1](x, y);
      put(x, y, color);
    }

  // ---------- sortie ----------

  out.width = W * UP;
  out.height = H * UP;
  const o = out.getContext('2d');
  for (const [k, color] of px) {
    const [x, y] = k.split(',').map(Number);
    o.fillStyle = color;
    o.fillRect(x * UP, y * UP, UP, UP);
  }
  // Biseau : jour en haut à gauche des lettres, ombre en bas à droite.
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      if (!at(x, y) || dist(x, y, true) < 2.1) continue;
      const up = !at(x, y - 3) || !at(x - 3, y);
      const low = !at(x, y + 3) || !at(x + 3, y);
      if (up === low) continue;
      o.fillStyle = up ? 'rgba(255,240,200,.3)' : 'rgba(0,0,0,.32)';
      o.fillRect(x * UP, y * UP, UP, UP);
    }
})();
