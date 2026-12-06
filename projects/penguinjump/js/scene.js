// Banquise : scène animée (ouvrier scène).
//
// Contrat (README) : Banquise.createScene(container, { count, labels }) → scene
//   scene.reset()            synchrone : pingouin sur la rive, icebergs intacts, animation en cours annulée
//   scene.jump(to, breaks)   → Promise<void> : ~1,2 s, ~2,3 s avec la chute
//   scene.cashOut()          → Promise<void> : ~1,4 s
//
// Tout est dessiné en SVG, généré ici. Couleurs : palette :root (css/style.css) et variables --bq-*
// (css/scene.css). Une boucle requestAnimationFrame pilotée par l'horloge : chaque pose est une
// fonction de l'instant, donc une animation peut être sautée jusqu'à sa fin ou annulée sans état
// bancal. Le décor (vagues, aurore, étoiles) est en animations CSS.
// La scène ne tire jamais au sort : elle joue ce qu'on lui dit. Le hasard ci-dessous ne sert qu'au
// décor (graines fixes) et aux particules.
(() => {
  "use strict";
  const B = (globalThis.Banquise ??= {});
  const NS = "http://www.w3.org/2000/svg";

  // ---------- Monde, en unités SVG (y vers le bas) ----------
  const SEA_Y = 300; // niveau de la mer
  const SHORE_TOP = 244; // dessus de la rive
  const SHORE_EDGE = 112; // bord de la falaise
  const SHORE_X = 64; // place du pingouin sur la rive
  const FIRST_X = 216; // centre du 1er iceberg
  const SPACING = 122; // écart entre deux icebergs
  const P_SCALE = 1.1; // taille du pingouin (dessiné pour ~55 unités de haut)
  const MIN_SCALE = 0.66; // px par unité au minimum : en dessous, la caméra suit le pingouin
  const WAVE_FRONT = 80; // longueurs d'onde : égales aux translations des keyframes
  const WAVE_BACK = 96; //   bq-drift-l / bq-drift-r de css/scene.css
  const PIECES = [
    // morceaux d'un iceberg qui cède : gauche, milieu (coule), droite
    { dx: -24, dy: 11, r: -26, sink: false },
    { dx: 4, dy: 175, r: 16, sink: true },
    { dx: 25, dy: 9, r: 23, sink: false },
  ];
  const iceX = (i) => FIRST_X + (i - 1) * SPACING;

  // ---------- Utilitaires ----------
  const clamp = (v, lo, hi) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const outCubic = (t) => 1 - (1 - t) ** 3;
  const inQuad = (t) => t * t;
  const outBack = (t, s = 1.70158) => 1 + (s + 1) * (t - 1) ** 3 + s * (t - 1) ** 2;
  const RAD = Math.PI / 180;
  const f = (n) => String(Math.round(n * 100) / 100);
  const rnd = Math.random; // particules uniquement

  /** Générateur pseudo-aléatoire à graine (mulberry32) : décor identique à chaque chargement. */
  const prng = (seed) => () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  const make = (tag, attrs, parent) => {
    const el = document.createElementNS(NS, tag);
    if (attrs) for (const k in attrs) el.setAttribute(k, attrs[k]);
    if (parent) parent.appendChild(el);
    return el;
  };

  /** setAttribute seulement si la valeur change (pas de repeint inutile). */
  const attrCache = new WeakMap();
  const setA = (el, name, value) => {
    let c = attrCache.get(el);
    if (!c) attrCache.set(el, (c = Object.create(null)));
    if (c[name] !== value) {
      c[name] = value;
      el.setAttribute(name, value);
    }
  };

  const poly = (pts) => pts.map(([x, y], i) => `${i ? "L" : "M"}${f(x)} ${f(y)}`).join("");

  const gradient = (defs, id, attrs, stops) => {
    const g = make("linearGradient", { id, ...attrs }, defs);
    for (const [offset, color, opacity = 1] of stops) {
      make("stop", { offset, style: `stop-color:${color};stop-opacity:${opacity}` }, g);
    }
  };

  /** Vague : n ondulations de longueur wl à partir de x0 ; fermée vers le bas si bottom est donné. */
  const wavePath = (x0, n, wl, y, amp, bottom) => {
    let d = `M${x0} ${y}`;
    for (let i = 0; i < n; i++) d += `q${wl / 4} ${-amp} ${wl / 2} 0t${wl / 2} 0`;
    return bottom == null ? d : `${d}V${bottom}H${x0}Z`;
  };

  const STAR = (() => {
    let d = "";
    for (let k = 0; k < 10; k++) {
      const r = k % 2 ? 0.45 : 1;
      const a = -Math.PI / 2 + (k * Math.PI) / 5;
      d += `${k ? "L" : "M"}${f(Math.cos(a) * r)} ${f(Math.sin(a) * r)}`;
    }
    return `${d}Z`;
  })();

  /**
   * Géométrie d'un iceberg, en coordonnées locales (origine : milieu de la ligne de flottaison).
   * Le corps est découpé d'avance en 3 morceaux le long de 2 fissures : collés, ils forment
   * l'iceberg intact ; séparés, ses débris.
   */
  function bergGeometry(rand) {
    const j = (a) => (rand() * 2 - 1) * a;
    const h = 38 + rand() * 7; // hauteur émergée
    const wt = 78 + rand() * 8; // largeur du dessus
    const ww = wt + 10 + rand() * 8; // largeur à la flottaison
    const d = 92 + rand() * 26; // profondeur immergée
    const left = [
      [-wt / 2, -h],
      [-wt / 2 - 3 + j(1.5), -h * 0.5],
      [-ww / 2, 0],
      [-ww / 2 - 6 + j(3), d * 0.3],
      [-ww / 2 - 1 + j(3), d * 0.62],
      [-ww * 0.3 + j(3), d * 0.88],
      [-ww * 0.13, d],
    ];
    const right = [
      [wt / 2, -h],
      [wt / 2 + 3 + j(1.5), -h * 0.48],
      [ww / 2, 0],
      [ww / 2 + 5 + j(3), d * 0.34],
      [ww / 2 + j(3), d * 0.66],
      [ww * 0.3 + j(3), d * 0.9],
      [ww * 0.14, d + j(4)],
    ];
    const N = 8;
    const crack = (top, bottom) => {
      const pts = [];
      for (let s = 0; s <= N; s++) {
        pts.push([lerp(top, bottom, s / N) + (s > 0 && s < N ? j(3.5) : 0), lerp(-h, d, s / N)]);
      }
      return pts;
    };
    const c1 = crack(-wt * 0.16 + j(2), -ww * 0.07);
    const c2 = crack(wt * 0.17 + j(2), ww * 0.08);

    // Calotte de neige : bord inférieur ondulé, fonction de x pour que les morceaux se raccordent.
    const p1 = rand() * 6;
    const p2 = rand() * 6;
    const capY = (x) => -h + 5.4 + 1.5 * Math.sin(x * 0.33 + p1) + Math.sin(x * 0.87 + p2);
    const cap = (xa, xb, overL, overR) => {
      const top = -h - 1.8;
      let s = overL
        ? `M${f(xa - overL)} ${f(-h + 2)}Q${f(xa - overL)} ${f(top)} ${f(xa + 2)} ${f(top)}`
        : `M${f(xa)} ${f(top)}`;
      s += overR
        ? `L${f(xb - 2)} ${f(top)}Q${f(xb + overR)} ${f(top)} ${f(xb + overR)} ${f(-h + 2)}`
        : `L${f(xb)} ${f(top)}`;
      const steps = Math.max(2, Math.ceil((xb - xa) / 3));
      for (let k = 0; k <= steps; k++) {
        const x = lerp(xb, xa, k / steps);
        s += `L${f(x)} ${f(capY(x))}`;
      }
      if (overL) s += `L${f(xa - overL)} ${f(-h + 2)}`;
      return `${s}Z`;
    };
    const between = (L, R) => `${poly([...L, ...R.slice().reverse()])}Z`;

    // Fissures visibles : partent de sous les pattes, longent les coupes jusque sous l'eau, + une branche.
    const crackD = (c, dir) => {
      const b = c[1];
      return (
        poly([[j(1.5), -h + 2.5], [c[0][0] * 0.55, -h + 6 + j(1.2)], c[1], c[2], c[3]]) +
        `M${f(b[0])} ${f(b[1])}l${f(dir * (7 + rand() * 4))} ${f(6 + rand() * 3)}`
      );
    };

    return {
      h,
      wt,
      body: between(left, right),
      cap: cap(-wt / 2, wt / 2, 2.5, 2.5),
      pieces: [
        { body: between(left, c1), cap: cap(-wt / 2, c1[0][0], 2.5, 0), cx: (-wt / 2 + c1[0][0]) / 2 },
        { body: between(c1, c2), cap: cap(c1[0][0], c2[0][0], 0, 0), cx: (c1[0][0] + c2[0][0]) / 2 },
        { body: between(c2, right), cap: cap(c2[0][0], wt / 2, 0, 2.5), cx: (c2[0][0] + wt / 2) / 2 },
      ],
      cracks: [crackD(c1, -1), crackD(c2, 1)],
      facet: `${poly([[wt * 0.2, -h + 5], [wt / 2, -h], right[1], [ww / 2, 0], [ww * 0.22, 0]])}Z`,
      glints: `M${f(-wt * 0.34)} ${f(-h + 11)}l2.6 10M${f(-wt * 0.26)} ${f(-h + 10)}l1.2 4.5`,
      labelY: (-h + 6) / 2 - 1,
    };
  }

  let uid = 0;

  B.createScene = (container, { count = 7, labels = [] } = {}) => {
    if (!container) throw new TypeError("Banquise.createScene : conteneur manquant.");
    count = Math.max(1, Math.floor(Number(count)) || 7);
    const id = `bq${++uid}`;
    const mql = typeof matchMedia === "function" ? matchMedia("(prefers-reduced-motion: reduce)") : null;
    const reducedMotion = () => !!(mql && mql.matches);
    const BAND = { left: -45, right: iceX(count) + 75, top: 120, bottom: 375 }; // ce qu'il faut voir
    const labelOf = (i) => String(labels[i - 1] ?? i);

    // ---------- Construction du SVG ----------
    container.classList.add("bq-host");
    const svg = make("svg", { class: "bq-svg", role: "img", "aria-label": "Banquise" });
    container.replaceChildren(svg);

    const defs = make("defs", null, svg);
    const user = { gradientUnits: "userSpaceOnUse", x1: 0, x2: 0 };
    gradient(defs, `${id}-sky`, { ...user, y1: SEA_Y - 420, y2: SEA_Y }, [
      [0, "var(--bq-sky-top)"],
      [0.55, "var(--night)"],
      [1, "var(--bq-sky-low)"],
    ]);
    gradient(defs, `${id}-sea`, { ...user, y1: SEA_Y, y2: SEA_Y + 260 }, [
      [0, "var(--sea)"],
      [1, "var(--sea-deep)"],
    ]);
    gradient(defs, `${id}-front`, { ...user, y1: SEA_Y, y2: SEA_Y + 130 }, [
      [0, "var(--sea)", 0.62],
      [1, "var(--sea-deep)", 0.96],
    ]);
    gradient(defs, `${id}-ice`, { ...user, y1: -46, y2: 130 }, [
      [0, "var(--ice)"],
      [0.16, "var(--ice)"],
      [0.3, "var(--ice-shade)"],
      [1, "var(--bq-ice-deep)"],
    ]);
    gradient(defs, `${id}-shore`, { ...user, y1: SHORE_TOP, y2: SEA_Y + 200 }, [
      [0, "var(--ice)"],
      [0.18, "var(--ice)"],
      [0.3, "var(--ice-shade)"],
      [1, "var(--bq-ice-deep)"],
    ]);
    gradient(defs, `${id}-ray`, { ...user, y1: SEA_Y, y2: SEA_Y + 230 }, [
      [0, "var(--bq-foam)", 0.13],
      [1, "var(--bq-foam)", 0],
    ]);
    const vertical = { x1: 0, y1: 1, x2: 0, y2: 0 };
    gradient(defs, `${id}-aur-a`, vertical, [
      [0, "var(--bq-aurora-a)", 0],
      [0.1, "var(--bq-aurora-a)", 0.36],
      [0.4, "var(--bq-aurora-a)", 0.13],
      [1, "var(--bq-aurora-a)", 0],
    ]);
    gradient(defs, `${id}-aur-b`, vertical, [
      [0, "var(--bq-aurora-b)", 0],
      [0.12, "var(--bq-aurora-b)", 0.28],
      [0.5, "var(--bq-aurora-b)", 0.1],
      [1, "var(--bq-aurora-b)", 0],
    ]);

    // Ciel (coordonnées du monde)
    make("rect", { x: -4000, y: SEA_Y - 3000, width: 9000, height: 3010, fill: `url(#${id}-sky)` }, svg);

    // Étoiles et aurore : calque en parallaxe, y compté depuis le haut de la vue.
    const skyPar = make("g", { class: "bq-sky" }, svg);
    {
      const rand = prng(99);
      const stars = make("g", null, skyPar);
      for (let n = 0; n < 170; n++) {
        const twinkle = rand() < 0.35;
        const c = make(
          "circle",
          {
            class: twinkle ? "bq-star bq-twinkle" : "bq-star",
            cx: f(-800 + rand() * 3600),
            cy: f(rand() * 320),
            r: f(0.5 + rand() ** 3 * 1.3),
            opacity: f(0.3 + rand() * 0.6),
          },
          stars,
        );
        if (twinkle) {
          c.style.animationDelay = `${(-rand() * 6).toFixed(2)}s`;
          c.style.animationDuration = `${(2.4 + rand() * 3).toFixed(2)}s`;
        }
      }
      const aurora = make("g", { class: "bq-aurora" }, skyPar);
      const curtain = (base, height, seed, grad) => {
        const r = prng(seed);
        const [q1, q2, q3, q4] = [r() * 6, r() * 6, r() * 6, r() * 6];
        const top = [];
        const bot = [];
        for (let x = -500; x <= 1900; x += 40) {
          const fold = 0.65 + 0.35 * Math.sin(x * 0.009 + q4);
          top.push([x, base - height * fold + 20 * Math.sin(x * 0.0045 + q1) + 10 * Math.sin(x * 0.013 + q2)]);
          bot.push([x, base + 12 * Math.sin(x * 0.006 + q3)]);
        }
        make("path", { d: `${poly([...bot, ...top.reverse()])}Z`, fill: `url(#${id}-${grad})` }, aurora);
      };
      curtain(170, 130, 11, "aur-a");
      curtain(140, 100, 23, "aur-b");
      curtain(190, 85, 37, "aur-a");
    }

    // Mer (fond) : dégradé, rayons de lumière, vague arrière
    const seaLayer = make("g", null, svg);
    make("rect", { x: -4000, y: SEA_Y, width: 9000, height: 3000, fill: `url(#${id}-sea)` }, seaLayer);
    for (let k = 0; k < 7; k++) {
      const x = -60 + k * 190;
      const ray = make(
        "path",
        { class: "bq-ray", fill: `url(#${id}-ray)`, d: `M${x} ${SEA_Y + 2}h34l-60 230h-44Z` },
        seaLayer,
      );
      ray.style.animationDelay = `${-k * 1.7}s`;
    }
    const backWave = make("g", { class: "bq-wave-back" }, seaLayer);
    make(
      "path",
      { class: "bq-sea-top", d: wavePath(-1600, Math.ceil(5200 / WAVE_BACK), WAVE_BACK, SEA_Y - 1.5, 2.6, SEA_Y + 2) },
      backWave,
    );

    // Rive de départ : banquise solide, calotte de neige, igloo
    {
      const layer = make("g", { class: "bq-shore" }, svg);
      const e = SHORE_EDGE;
      const t = SHORE_TOP;
      make(
        "path",
        {
          fill: `url(#${id}-shore)`,
          d: `${poly([
            [-4000, t + 3],
            [-160, t + 3],
            [-80, t + 1],
            [e - 16, t],
            [e, t + 4],
            [e + 5, t + 19],
            [e + 1, t + 33],
            [e + 7, SEA_Y + 2],
            [e + 17, SEA_Y + 30],
            [e + 11, SEA_Y + 66],
            [e + 28, SEA_Y + 128],
            [e + 22, SEA_Y + 3000],
            [-4000, SEA_Y + 3000],
          ])}Z`,
        },
        layer,
      );
      make(
        "path",
        {
          class: "bq-shore-line",
          d: `M${e - 34} ${t + 17}L${e + 3} ${t + 19}M${e - 58} ${t + 31}L${e + 1} ${t + 33}M${e - 20} ${t + 46}L${e + 4} ${t + 47}`,
        },
        layer,
      );
      const capY = (x) => t + 7 + 1.6 * Math.sin(x * 0.29) + 1.1 * Math.sin(x * 0.71 + 1);
      let d = `M-4000 ${t - 2}L${e - 3} ${t - 2}Q${e + 4} ${t - 2} ${e + 4} ${t + 5}`;
      for (let x = e; x >= -400; x -= 3) d += `L${f(x)} ${f(capY(x))}`;
      make("path", { class: "bq-snow", d: `${d}L-4000 ${t + 7}Z` }, layer);
      make("ellipse", { class: "bq-snow", cx: -150, cy: t - 1, rx: 46, ry: 8 }, layer);
      make("ellipse", { class: "bq-snow", cx: -310, cy: t - 1, rx: 64, ry: 8 }, layer);
      make("ellipse", { class: "bq-snow", cx: e - 28, cy: t, rx: 16, ry: 3.5 }, layer);

      const gx = -2;
      const r = 30;
      const ry = 27;
      make("path", { class: "bq-igloo", d: `M${gx - r} ${t}A${r} ${ry} 0 0 1 ${gx + r} ${t}Z` }, layer);
      let lines = "";
      for (const hh of [9, 18]) {
        const w = r * Math.sqrt(1 - (hh / ry) ** 2);
        lines += `M${f(gx - w)} ${t - hh}Q${gx} ${t - hh - 3} ${f(gx + w)} ${t - hh}`;
      }
      lines += `M${gx - 14} ${t}v-9M${gx + 6} ${t}v-9M${gx - 22} ${t - 9}v-9M${gx - 4} ${t - 9.6}v-8.8M${gx + 13} ${t - 9}v-9M${gx - 9} ${t - 18.6}v-6`;
      make("path", { class: "bq-igloo-line", d: lines }, layer);
      const door = `M${gx + 18} ${t}v-8a4 4 0 0 1 8 0v8Z`;
      make("path", { class: "bq-igloo", d: `M${gx + 14} ${t}v-10a8 8 0 0 1 16 0v10Z` }, layer);
      make("path", { class: "bq-door", d: door }, layer);
      make("path", { class: "bq-door-glow", d: door }, layer);
    }

    // Icebergs
    const bergLayer = make("g", null, svg);
    const bergs = [];
    for (let i = 1; i <= count; i++) {
      const rand = prng(4242 + i * 977);
      const g = bergGeometry(rand);
      const el = make("g", { class: "bq-berg" }, bergLayer);
      const whole = make("g", null, el); // sous-couche intacte : masque les jointures des morceaux
      make("path", { d: g.body, fill: `url(#${id}-ice)` }, whole);
      make("path", { class: "bq-snow", d: g.cap }, whole);
      const pieces = g.pieces.map((pc, k) => {
        const pe = make("g", null, el);
        make("path", { d: pc.body, fill: `url(#${id}-ice)` }, pe);
        make("path", { class: "bq-snow", d: pc.cap }, pe);
        return { el: pe, cx: pc.cx, ...PIECES[k] };
      });
      const deco = make("g", null, el);
      make("path", { class: "bq-facet", d: g.facet }, deco);
      make("path", { class: "bq-glint", d: g.glints }, deco);
      const cracks = make("g", { class: "bq-cracks", display: "none" }, el);
      const crackEls = g.cracks.map((d) =>
        make("path", { d, pathLength: 1, "stroke-dasharray": "1 1.2", "stroke-dashoffset": 1 }, cracks),
      );
      make("ellipse", { class: "bq-marker", cx: 0, cy: f(-g.h - 0.6), rx: 17, ry: 3.6 }, el);
      const lab = make("g", { class: "bq-label", transform: `translate(0 ${f(g.labelY)})` }, el);
      const glow = make("rect", { class: "bq-label-glow" }, lab);
      const pill = make("rect", { class: "bq-label-pill" }, lab);
      const text = make("text", { class: "bq-label-text", x: 0, y: 0, dy: "0.35em", "text-anchor": "middle" }, lab);
      text.textContent = labelOf(i);
      bergs.push({
        i,
        x: iceX(i),
        h: g.h,
        labelMax: g.wt - 8,
        el,
        whole,
        pieces,
        deco,
        cracks,
        crackEls,
        glow,
        pill,
        text,
        ph1: rand() * 6.283,
        ph2: rand() * 6.283,
        crackAt: null,
        crackDur: 430,
        breakAt: null,
        fast: false,
        dipAt: null,
        dipAmp: 0,
        cur: null,
      });
    }

    // Pingouin (origine : entre les pattes)
    const peng = (() => {
      const FLIPPER = "M-1.6 -2.2C-7.4 0.8-9.8 10.4-7.6 19.2C-6.9 21.4-4.4 21-3.7 18.8C-1.5 12.2 1.4 5.2 1.6-1Z";
      const root = make("g", { class: "bq-peng", "data-mood": "idle" }, svg);
      const body = make("g", null, root);
      const flipL = make("g", null, body);
      make("path", { class: "bq-pd", d: FLIPPER }, flipL);
      const flipR = make("g", null, body);
      make("path", { class: "bq-pd", d: FLIPPER }, flipR);
      make("ellipse", { class: "bq-pd", cx: 0, cy: -25, rx: 17, ry: 24 }, body);
      make("path", { class: "bq-pd", d: "M-2.4-47.5C-3.6-53.5 1.2-57 4.6-55.6C1.8-54.2 1.2-51.4 2.2-47.5Z" }, body);
      make("ellipse", { class: "bq-pw", cx: 0, cy: -17.5, rx: 12.8, ry: 15.5 }, body);
      make("circle", { class: "bq-pw", cx: -5.6, cy: -35.5, r: 7.4 }, body);
      make("circle", { class: "bq-pw", cx: 5.6, cy: -35.5, r: 7.4 }, body);
      make("circle", { class: "bq-blush", cx: -9, cy: -31, r: 2.1 }, body);
      make("circle", { class: "bq-blush", cx: 9, cy: -31, r: 2.1 }, body);
      const eyes = make("g", null, body);
      const open = make("g", { class: "bq-m bq-m-idle" }, eyes);
      const wide = make("g", { class: "bq-m bq-m-alarmed" }, eyes);
      const sad = make("g", { class: "bq-m bq-m-sad" }, eyes);
      for (const s of [-1, 1]) {
        const x = s * 5.6;
        make("circle", { class: "bq-eye", cx: x, cy: -36.5, r: 2.6 }, open);
        make("circle", { class: "bq-eye-hl", cx: f(x + 0.9), cy: -37.5, r: 0.9 }, open);
        make("circle", { class: "bq-eye", cx: x, cy: -36.8, r: 3.3 }, wide);
        make("circle", { class: "bq-eye-hl", cx: f(x + 1.1), cy: -38, r: 1.2 }, wide);
        make("circle", { class: "bq-eye-hl", cx: f(x - 1), cy: -35.6, r: 0.5 }, wide);
        make("path", { class: "bq-eye", d: `M${f(x - 2.7)} -36.4A2.7 2.7 0 0 0 ${f(x + 2.7)} -36.4Z` }, sad);
      }
      make("path", { class: "bq-eye-line", style: "stroke-width:1.2", d: "M-8.8-36.6H-2.4M2.4-36.6H8.8" }, sad);
      make("path", { class: "bq-eye-line", style: "stroke-width:1.6", d: "M-8.8-39.2L-3.6-41.4M8.8-39.2L3.6-41.4" }, sad);
      make("path", { class: "bq-m bq-m-happy bq-eye-line", d: "M-8.3-35.4Q-5.6-39.6-2.9-35.4M2.9-35.4Q5.6-39.6 8.3-35.4" }, eyes);
      make("path", { class: "bq-beak", d: "M-3.8-32.2Q0-34.6 3.8-32.2Q1.8-27.6 0-27.4Q-1.8-27.6-3.8-32.2Z" }, body);
      make("path", { class: "bq-m bq-m-alarmed bq-sweat", d: "M14.2-48Q17.6-43.2 14.2-41.6Q10.8-43.2 14.2-48Z" }, body);
      make("path", { class: "bq-m bq-m-sad bq-tear", d: "M-8.6-34.2Q-6-30-8.6-28.6Q-11.2-30-8.6-34.2Z" }, body);
      make("ellipse", { class: "bq-feet", cx: -6.5, cy: -1.6, rx: 5.6, ry: 2.6 }, body);
      make("ellipse", { class: "bq-feet", cx: 6.5, cy: -1.6, rx: 5.6, ry: 2.6 }, body);
      return { root, body, flipL, flipR, eyes };
    })();

    // Eau de premier plan : teinte ce qui est immergé (bas des icebergs, pingouin à l'eau)
    {
      const front = make("g", { class: "bq-front" }, svg);
      const wave = make("g", { class: "bq-wave-front" }, front);
      const n = Math.ceil(5200 / WAVE_FRONT);
      make("path", { fill: `url(#${id}-front)`, d: wavePath(-1600, n, WAVE_FRONT, SEA_Y + 1, 2.3, SEA_Y + 3000) }, wave);
      make("path", { class: "bq-wave-line", d: wavePath(-1600, n, WAVE_FRONT, SEA_Y + 1, 2.3) }, wave);
      for (const [dy, op, dash, w] of [
        [16, 0.14, "14 66", 1.4],
        [34, 0.1, "26 54", 1.2],
        [58, 0.08, "10 70", 1],
      ]) {
        make(
          "path",
          { class: "bq-shimmer", d: `M-1600 ${SEA_Y + dy}H3600`, opacity: op, "stroke-dasharray": dash, "stroke-width": w },
          front,
        );
      }
    }

    // Effets : particules, rond autour du pingouin à l'eau
    const fx = make("g", { class: "bq-fx" }, svg);
    const ring = make("ellipse", { class: "bq-ring", display: "none", rx: 28, ry: 5 }, fx);

    // ---------- État ----------
    let pos = 0; // 0 = rive, i = iceberg i
    let fallen = false; // pingouin à l'eau (iceberg pos brisé)
    let mood = "idle"; // idle | happy | alarmed | sad
    let celebrated = false; // après cashOut, jusqu'au reset
    let action = null; // animation en cours (une seule à la fois)
    let raf = 0;
    let lastNow = 0;
    let lastR = null;
    let blinkAt = 0;
    let labelsFitted = false;
    const parts = [];
    const cam = { x: 0, y: 0, vw: 1000, vh: 560, follow: false, snap: true, ready: false };

    // ---------- Poses ----------
    function bergXform(b, now, R) {
      let x = b.x;
      let y = SEA_Y;
      let a = 0;
      if (!R) {
        y += 2.2 * Math.sin(now * 0.0012 + b.ph1);
        a = 1.4 * Math.sin(now * 0.0009 + b.ph2);
      }
      if (b.dipAt != null) {
        const t = now - b.dipAt; // l'iceberg s'enfonce sous l'impact puis remonte
        if (t >= 0 && t < 1200) y += b.dipAmp * Math.exp(-t / 230) * Math.sin(t / 60);
      }
      if (b.crackAt != null && b.breakAt == null && !R) {
        const k = clamp((now - b.crackAt) / 400, 0, 1); // tremblement pendant les fissures
        x += k * 1.3 * Math.sin(now * 0.11);
        a += k * 0.8 * Math.sin(now * 0.083);
      }
      return { x, y, a };
    }

    /** Point d'appui (pattes) sur la rive ou sur le dessus de l'iceberg i. */
    function standPose(i, now, R) {
      if (i <= 0) return { x: SHORE_X, y: SHORE_TOP - 1, rot: 0 };
      const b = bergs[i - 1];
      const t = bergXform(b, now, R);
      const a = t.a * RAD;
      const h = b.h + 0.8;
      return { x: t.x + h * Math.sin(a), y: t.y - h * Math.cos(a), rot: t.a };
    }

    /** Pingouin qui flotte, dépité, là où l'iceberg i a cédé. */
    function floatPose(i, now, R) {
      return {
        x: iceX(i) + 3,
        y: SEA_Y + 25 + (R ? 0 : 1.6 * Math.sin(now * 0.0021)),
        rot: R ? 4 : 6 * Math.sin(now * 0.0013),
        sx: 1,
        sy: 1,
        fl: 58 + (R ? 0 : 4 * Math.sin(now * 0.0031)),
        ring: true,
      };
    }

    function idlePose(now, R) {
      if (fallen) return floatPose(pos, now, R);
      const s = standPose(pos, now, R);
      const br = R ? 0 : Math.sin(now * 0.00225); // respiration
      const fl = mood === "happy" ? (R ? 34 : 34 + 10 * Math.sin(now * 0.012)) : 5 + 3 * br;
      return { x: s.x, y: s.y, rot: s.rot, sx: 1 + 0.012 * br, sy: 1 + 0.024 * br, fl };
    }

    function blink(now) {
      if (!blinkAt || now > blinkAt + 160) {
        blinkAt = now + (blinkAt && rnd() < 0.2 ? 180 : 1800 + rnd() * 3400);
      }
      const t = now - blinkAt;
      return t < 0 || t > 160 ? 1 : Math.max(0.1, Math.abs(t - 80) / 80);
    }

    function applyPose(p, now, R) {
      setA(peng.root, "transform", `translate(${f(p.x)} ${f(p.y)}) rotate(${f(p.rot || 0)}) scale(${P_SCALE})`);
      setA(peng.body, "transform", `scale(${f(p.sx ?? 1)} ${f(p.sy ?? 1)})`);
      const fl = p.fl ?? 5;
      setA(peng.flipL, "transform", `translate(-15 -31) rotate(${f(fl)})`);
      setA(peng.flipR, "transform", `translate(15 -31) scale(-1 1) rotate(${f(p.fr ?? fl)})`);
      const m = p.mood || mood;
      setA(peng.root, "data-mood", m);
      let es = p.eyeS ?? 1;
      if (!R && (m === "idle" || m === "alarmed")) es = Math.min(es, blink(now));
      setA(peng.eyes, "transform", es >= 0.999 ? "" : `translate(0 -36.5) scale(1 ${f(es)}) translate(0 36.5)`);
      if (p.ring) {
        setA(ring, "display", "inline");
        setA(ring, "cx", f(p.x));
        setA(ring, "cy", f(SEA_Y + 1.5));
        setA(ring, "rx", f(28 + (R ? 0 : 2.4 * Math.sin(now * 0.004))));
      } else {
        setA(ring, "display", "none");
      }
    }

    // ---------- Icebergs ----------
    function drawBerg(b, now, R) {
      const t = bergXform(b, now, R);
      b.cur = t;
      setA(b.el, "transform", `translate(${f(t.x)} ${f(t.y)}) rotate(${f(t.a)})`);
      if (b.crackAt != null && b.breakAt == null) {
        const k = clamp((now - b.crackAt) / b.crackDur, 0, 1);
        b.crackEls.forEach((c, n) => {
          setA(c, "stroke-dashoffset", f(1 - outCubic(clamp(k * 1.3 - n * 0.3, 0, 1))));
        });
      }
      if (b.breakAt == null) return;
      const t2 = (now - b.breakAt) * (b.fast ? 2.5 : 1);
      b.pieces.forEach((p, k) => {
        if (p.sink) {
          const u = clamp(t2 / 1500, 0, 1);
          if (u >= 1) return setA(p.el, "display", "none");
          setA(p.el, "transform", `translate(${f(p.dx * u)} ${f(p.dy * inQuad(u) + 6 * u)}) rotate(${f(p.r * u)} ${f(p.cx)} 0)`);
          setA(p.el, "opacity", f(u < 0.5 ? 1 : 1 - (u - 0.5) / 0.5));
        } else {
          const u = clamp(t2 / 800, 0, 1);
          const e = b.fast ? outCubic(u) : outBack(u, 2);
          let dy = p.dy * e;
          let r = p.r * e;
          if (!R) {
            r += u * 2.4 * Math.sin(now * 0.0017 + k * 2);
            dy += u * 1.4 * Math.sin(now * 0.002 + k);
          }
          setA(p.el, "transform", `translate(${f(p.dx * outCubic(u))} ${f(dy)}) rotate(${f(r)} ${f(p.cx)} 0)`);
        }
      });
    }

    function crackBerg(b, t, R) {
      b.crackAt = t;
      b.crackDur = R ? 180 : 430;
      setA(b.cracks, "display", "inline");
    }

    function breakBerg(b, t, R) {
      b.breakAt = t;
      b.fast = R;
      setA(b.whole, "display", "none");
      setA(b.deco, "display", "none");
      setA(b.cracks, "display", "none");
    }

    function restoreBerg(b) {
      b.crackAt = b.breakAt = b.dipAt = null;
      b.fast = false;
      setA(b.whole, "display", "inline");
      setA(b.deco, "display", "inline");
      setA(b.cracks, "display", "none");
      for (const c of b.crackEls) setA(c, "stroke-dashoffset", "1");
      for (const p of b.pieces) {
        setA(p.el, "transform", "");
        setA(p.el, "opacity", "1");
        setA(p.el, "display", "inline");
      }
    }

    /** Ajuste les pastilles des labels à la largeur du texte (réduit la police si ça déborde). */
    function fitLabels() {
      let measured = true;
      for (const b of bergs) {
        b.text.style.fontSize = "";
        let w = 0;
        try {
          w = b.text.getComputedTextLength();
        } catch {
          w = 0;
        }
        if (!(w > 0)) {
          measured = false;
          w = b.text.textContent.length * 18 * 0.56;
        }
        let fs = 18;
        const max = b.labelMax - 12;
        if (w > max) {
          fs = Math.max(9, (18 * max) / w);
          w = (w * fs) / 18;
          b.text.style.fontSize = `${f(fs)}px`;
        }
        const pw = w + 12;
        const ph = fs + 4;
        for (const r of [b.pill, b.glow]) {
          r.setAttribute("x", f(-pw / 2));
          r.setAttribute("y", f(-ph / 2));
          r.setAttribute("width", f(pw));
          r.setAttribute("height", f(ph));
          r.setAttribute("rx", f(ph / 2));
        }
      }
      return measured;
    }

    function describe() {
      if (fallen) return `Banquise : l'iceberg ${pos} a cédé, le pingouin est à l'eau.`;
      if (pos === 0) return "Banquise : le pingouin attend sur la rive.";
      const party = celebrated ? ", il fête son gain" : "";
      return `Banquise : le pingouin est sur l'iceberg ${pos} sur ${count} (${labelOf(pos)})${party}.`;
    }

    /** Classes d'état des icebergs : franchis (grisés), courant, prochain (mis en avant), brisé. */
    function refresh() {
      for (const b of bergs) {
        const cl = b.el.classList;
        cl.toggle("is-passed", b.i < pos);
        cl.toggle("is-current", b.i === pos && !fallen);
        cl.toggle("is-next", b.i === pos + 1 && !fallen && !celebrated);
        cl.toggle("is-broken", b.breakAt != null);
      }
      svg.setAttribute("aria-label", describe());
    }

    // ---------- Particules ----------
    const fadeOut = (k) => 1 - k * k;

    function addPart(el, t0, o) {
      fx.appendChild(el);
      parts.push({
        el,
        t0,
        life: 600,
        x: 0,
        y: 0,
        vx: 0,
        vy: 0,
        g: 0,
        rot: 0,
        spin: 0,
        s: 1,
        flip: 0,
        water: false,
        fade: fadeOut,
        custom: null,
        ...o,
      });
    }

    function drawParticles(now) {
      for (let n = parts.length - 1; n >= 0; n--) {
        const p = parts[n];
        const ms = now - p.t0;
        const k = ms / p.life;
        if (ms < 0) {
          setA(p.el, "opacity", "0");
          continue;
        }
        let gone = k >= 1;
        if (!gone && p.custom) {
          p.custom(p, k);
          continue;
        }
        const t = ms / 1000;
        const x = p.x + p.vx * t;
        const y = p.y + p.vy * t + 0.5 * p.g * t * t;
        if (p.water && t > 0.1 && y > SEA_Y + 1) gone = true; // retombé dans l'eau
        if (gone) {
          p.el.remove();
          parts.splice(n, 1);
          continue;
        }
        const sx = p.flip ? p.s * Math.cos(t * p.flip) : p.s;
        setA(p.el, "transform", `translate(${f(x)} ${f(y)}) rotate(${f(p.rot + p.spin * t)}) scale(${f(sx)} ${f(p.s)})`);
        setA(p.el, "opacity", f(p.fade(k)));
      }
    }

    function clearParticles() {
      for (const p of parts) p.el.remove();
      parts.length = 0;
    }

    function snowPuff(x, y, now) {
      for (let n = 0; n < 10; n++) {
        const dir = n % 2 ? 1 : -1;
        addPart(make("circle", { class: "bq-p-snow", r: 1 }), now, {
          x: x + dir * rnd() * 9,
          y: y - 1,
          vx: dir * (18 + rnd() * 60),
          vy: -(22 + rnd() * 55),
          g: 240,
          s: 1.3 + rnd() * 1.6,
          life: 420 + rnd() * 260,
        });
      }
    }

    function ripples(x, now, n) {
      for (let i = 0; i < n; i++) {
        addPart(make("ellipse", { class: "bq-p-ripple" }), now + i * 220, {
          life: 1300,
          custom: (p, k) => {
            const rx = 10 + 78 * outCubic(k);
            setA(p.el, "cx", f(x));
            setA(p.el, "cy", f(SEA_Y + 1.5));
            setA(p.el, "rx", f(rx));
            setA(p.el, "ry", f(rx * 0.2));
            setA(p.el, "stroke-width", f(0.5 + 1.6 * (1 - k)));
            setA(p.el, "opacity", f(0.8 * (1 - k)));
          },
        });
      }
    }

    function splash(x, now) {
      for (let n = 0; n < 16; n++) {
        addPart(make("ellipse", { class: "bq-p-drop", rx: 1, ry: 1.35 }), now, {
          x: x + (rnd() * 2 - 1) * 11,
          y: SEA_Y - 1,
          vx: (rnd() * 2 - 1) * 95,
          vy: -(100 + rnd() * 175),
          g: 720,
          s: 1.4 + rnd() * 1.9,
          life: 1100,
          water: true,
          fade: (k) => 1 - k ** 3,
        });
      }
      addPart(make("ellipse", { class: "bq-p-foam" }), now, {
        life: 520,
        custom: (p, k) => {
          const rx = 8 + 30 * outCubic(k);
          setA(p.el, "cx", f(x));
          setA(p.el, "cy", f(SEA_Y + 1));
          setA(p.el, "rx", f(rx));
          setA(p.el, "ry", f(rx * 0.26));
          setA(p.el, "opacity", f(0.85 * (1 - k)));
        },
      });
      ripples(x, now, 3);
    }

    function iceChips(b, now) {
      const t = b.cur || bergXform(b, now, false);
      const a = t.a * RAD;
      for (let n = 0; n < 7; n++) {
        const lx = (rnd() * 2 - 1) * 30;
        const ly = -b.h + rnd() * 14;
        addPart(make("path", { class: "bq-p-chip", d: "M-1-1L1.3-0.5L-0.2 1.2Z" }), now, {
          x: t.x + lx * Math.cos(a) - ly * Math.sin(a),
          y: t.y + lx * Math.sin(a) + ly * Math.cos(a),
          vx: (lx < 0 ? -1 : 1) * (25 + rnd() * 60),
          vy: -(30 + rnd() * 70),
          g: 520,
          spin: (rnd() * 2 - 1) * 500,
          s: 2 + rnd() * 2.2,
          life: 1000,
          water: true,
        });
      }
    }

    function exclaim(x, y, now) {
      const el = make("text", { class: "bq-p-bang", "text-anchor": "middle" });
      el.textContent = "!";
      addPart(el, now, {
        life: 620,
        custom: (p, k) => {
          const s = k < 0.2 ? Math.max(0, outBack(k / 0.2, 2.5)) : 1;
          setA(p.el, "transform", `translate(${f(x)} ${f(y - 6 * k)}) scale(${f(s)})`);
          setA(p.el, "opacity", f(k < 0.7 ? 1 : (1 - k) / 0.3));
        },
      });
    }

    function celebrate(x, y, now, stars, coins, still) {
      for (let i = 0; i < stars; i++) {
        const el = make("path", { class: "bq-p-star", d: STAR });
        if (still) {
          // mouvement réduit : étoiles fixes qui apparaissent puis s'effacent
          const a = -Math.PI / 2 + (i - (stars - 1) / 2) * 0.7;
          addPart(el, now, {
            x: x + Math.cos(a) * 34,
            y: y + Math.sin(a) * 26,
            s: 5,
            life: 800,
            fade: (k) => (k < 0.25 ? k / 0.25 : 1 - (k - 0.25) / 0.75),
          });
        } else {
          addPart(el, now, {
            x: x + (rnd() * 2 - 1) * 8,
            y,
            vx: (rnd() * 2 - 1) * 125,
            vy: -(150 + rnd() * 120),
            g: 340,
            rot: rnd() * 72,
            spin: (rnd() * 2 - 1) * 540,
            s: 4.5 + rnd() * 3,
            life: 1000 + rnd() * 300,
            fade: (k) => (k < 0.6 ? 1 : 1 - (k - 0.6) / 0.4),
          });
        }
      }
      for (let i = 0; i < coins; i++) {
        const el = make("g", { class: "bq-p-coin" });
        make("circle", { r: 1 }, el);
        make("circle", { class: "bq-p-coin-rim", r: 0.62 }, el);
        addPart(el, now, {
          x,
          y,
          vx: (rnd() * 2 - 1) * 105,
          vy: -(170 + rnd() * 110),
          g: 420,
          flip: 9 + rnd() * 8,
          s: 4 + rnd(),
          life: 1150,
          fade: (k) => (k < 0.65 ? 1 : 1 - (k - 0.65) / 0.35),
        });
      }
    }

    // ---------- Caméra ----------
    function layout() {
      const cw = container.clientWidth;
      const ch = container.clientHeight;
      if (!cw || !ch) {
        cam.ready = false;
        return;
      }
      const W = BAND.right - BAND.left;
      const H = BAND.bottom - BAND.top;
      const scale = Math.min(ch / H, Math.max(cw / W, MIN_SCALE));
      cam.vw = cw / scale;
      cam.vh = ch / scale;
      cam.follow = cam.vw < W - 0.5;
      cam.y = BAND.top - (cam.vh - H) * 0.6; // l'espace en trop va surtout au ciel
      cam.snap = true;
      cam.ready = true;
    }

    function updateCamera(px, dt, R) {
      if (!cam.ready) return;
      const target = cam.follow
        ? clamp(px - cam.vw * 0.32, BAND.left, BAND.right - cam.vw)
        : (BAND.left + BAND.right - cam.vw) / 2;
      if (cam.snap || R) {
        cam.x = target;
        cam.snap = false;
      } else {
        cam.x += (target - cam.x) * (1 - Math.exp(-dt * 5));
      }
      setA(svg, "viewBox", `${f(cam.x)} ${f(cam.y)} ${f(cam.vw)} ${f(cam.vh)}`);
      setA(skyPar, "transform", `translate(${f(cam.x * 0.8)} ${f(cam.y)})`);
    }

    // ---------- Boucle ----------
    function draw(now) {
      const R = reducedMotion();
      if (R !== lastR) {
        lastR = R;
        container.classList.toggle("bq-rm", R);
      }
      const dt = lastNow ? clamp((now - lastNow) / 1000, 0, 0.1) : 0;
      if (now > lastNow) lastNow = now;
      let pose = null;
      const act = action;
      if (act) {
        const el = Math.max(0, now - act.start);
        for (const ev of act.events) {
          if (!ev.fired && el >= ev.at) {
            ev.fired = true;
            ev.fn(act.start + ev.at, now);
          }
        }
        if (el >= act.dur) finish(act, false);
        else pose = act.pose(el, now);
      }
      for (const b of bergs) drawBerg(b, now, R);
      if (!pose) pose = idlePose(now, R);
      applyPose(pose, now, R);
      drawParticles(now);
      updateCamera(R && action ? action.focusX : pose.x, dt, R);
    }

    function tick(now) {
      raf = 0;
      if (!svg.isConnected) {
        // scène retirée du document : on termine proprement et on s'arrête
        settle();
        clearParticles();
        return;
      }
      draw(now);
      // Mouvement réduit et rien en cours : plus rien ne bouge, on dort jusqu'au prochain appel.
      if (reducedMotion() && !action && !parts.length) return;
      raf = requestAnimationFrame(tick);
    }

    function ensureLoop() {
      if (!raf && svg.isConnected) raf = requestAnimationFrame(tick);
    }

    // ---------- Animations (promesses) ----------
    function start(act) {
      act.events.sort((a, b) => a.at - b.at);
      return new Promise((resolve) => {
        act.resolve = resolve;
        act.start = performance.now();
        // Filet : sans requestAnimationFrame (onglet masqué…), l'animation se termine quand même.
        act.timer = setTimeout(() => {
          if (action !== act) return;
          finish(act, true);
          draw(performance.now());
        }, act.dur + 600);
        action = act;
        ensureLoop();
      });
    }

    /** Termine l'action : normalement (fin de course) ou d'un coup (snapped : état final, sans particules). */
    function finish(act, snapped) {
      if (action !== act) return;
      action = null;
      clearTimeout(act.timer);
      const now = performance.now();
      for (const ev of act.events) {
        if (ev.fired) continue;
        ev.fired = true;
        if (!snapped) ev.fn(act.start + ev.at, now);
        else if (!ev.fx) ev.fn(now - 1e5, now);
      }
      act.onEnd();
      act.resolve();
    }

    function settle() {
      if (action) finish(action, true);
    }

    function newAction(dur, focusX) {
      const act = { dur, focusX, events: [], pose: null, onEnd: null, start: 0, timer: 0, resolve: null };
      const on = (at, fn, fxOnly = false) => act.events.push({ at, fn, fx: fxOnly, fired: false });
      return [act, on];
    }

    // ---------- API ----------
    function reset() {
      const act = action;
      if (act) {
        action = null;
        clearTimeout(act.timer);
      }
      clearParticles();
      pos = 0;
      fallen = false;
      mood = "idle";
      celebrated = false;
      for (const b of bergs) restoreBerg(b);
      refresh();
      cam.snap = true;
      draw(performance.now());
      ensureLoop();
      if (act) act.resolve(); // aucune promesse orpheline
    }

    function jump(to, breaks) {
      to = Number(to);
      breaks = !!breaks;
      if (!Number.isInteger(to) || to < 1 || to > count) {
        console.warn(`Banquise scene.jump(${to}) : iceberg hors limites (1..${count}).`);
        return Promise.resolve();
      }
      settle();
      if (fallen) {
        console.warn("Banquise scene.jump : le pingouin est à l'eau, appeler reset() d'abord.");
        return Promise.resolve();
      }
      if (to !== pos + 1) console.warn(`Banquise scene.jump(${to}) depuis la position ${pos}.`);
      if (celebrated || mood !== "idle") {
        celebrated = false;
        mood = "idle";
        refresh();
      }

      const from = pos;
      const b = bergs[to - 1];
      const R0 = reducedMotion();
      const tTake = R0 ? 0 : 230; // accroupi
      const tAir = R0 ? 380 : 520; // vol
      const tLand = tTake + tAir;
      const tSquash = R0 ? 140 : 320;
      const tCrack = tLand + (R0 ? 40 : 110);
      const tSplit = tCrack + (R0 ? 260 : 480);
      const tFall = R0 ? 300 : 340;
      const tSurf = tSplit + tFall;
      const tRise = R0 ? 240 : 520;
      const dur = breaks ? tSurf + tRise + (R0 ? 0 : 120) : tLand + tSquash + (R0 ? 0 : 130);
      const yDeep = SEA_Y + 46;
      const [act, on] = newAction(dur, iceX(to));

      on(tLand, (t) => {
        pos = to;
        if (!R0) {
          b.dipAt = t;
          b.dipAmp = breaks ? 7 : 5;
        }
        refresh();
      });
      if (!R0) on(tLand, (t, now) => {
        const s = standPose(to, now, false);
        snowPuff(s.x, s.y, now);
      }, true);
      if (breaks) {
        on(tCrack, (t) => crackBerg(b, t, R0));
        on(tSplit, (t) => {
          breakBerg(b, t, R0);
          fallen = true;
          refresh();
        });
        if (!R0) {
          on(tCrack, (t, now) => {
            const s = standPose(to, now, false);
            exclaim(s.x + 20, s.y - 64, now);
          }, true);
          on(tSplit, (t, now) => iceChips(b, now), true);
          on(tSplit + tFall * 0.66, (t, now) => splash(iceX(to) + 4, now), true);
        } else {
          on(tSurf, (t, now) => ripples(iceX(to) + 3, now, 1), true);
        }
      }
      act.onEnd = () => {
        pos = to;
        fallen = breaks;
        mood = breaks ? "sad" : "idle";
        refresh();
      };

      act.pose = (el, now) => {
        if (el < tTake) {
          // anticipation : il s'accroupit, plisse les yeux
          const s = standPose(from, now, R0);
          const c = outCubic(el / tTake);
          return { x: s.x, y: s.y, rot: s.rot, sx: 1 + 0.14 * c, sy: 1 - 0.22 * c, fl: 5 + 24 * c, eyeS: 1 - 0.35 * c };
        }
        if (el < tLand) {
          // arc, étiré à l'impulsion, ailerons qui battent
          const u = (el - tTake) / tAir;
          const s = standPose(from, now, R0);
          const e = standPose(to, now, R0);
          const st = R0 ? 0 : u < 0.5 ? 0.18 * (1 - 2 * u) : 0.07 * (2 * u - 1);
          return {
            x: lerp(s.x, e.x, u),
            y: lerp(s.y, e.y, u) - (R0 ? 26 : 62) * 4 * u * (1 - u),
            rot: R0 ? 0 : 10 * Math.sin(Math.PI * u),
            sx: 1 - st * 0.5,
            sy: 1 + st,
            fl: R0 ? 30 : 29 + 50 * Math.sin(Math.PI * u) + 14 * Math.sin(6 * Math.PI * u) * Math.sin(Math.PI * u),
          };
        }
        if (!breaks || el < tSplit) {
          // atterrissage : écrasement amorti ; si ça casse, fissures et panique
          const s = standPose(to, now, R0);
          const k = clamp((el - tLand) / tSquash, 0, 1);
          const sq = R0 ? 0 : 0.27 * Math.exp(-3.4 * k) * Math.cos(3 * Math.PI * k);
          const p = { x: s.x, y: s.y, rot: s.rot, sx: 1 + sq * 0.65, sy: 1 - sq, fl: 5 + (R0 ? 0 : 30 * (1 - outCubic(k))) };
          if (!breaks) {
            p.mood = "happy";
          } else if (el >= tCrack) {
            p.mood = "alarmed";
            p.fl = lerp(p.fl, 44, clamp((el - tCrack) / 160, 0, 1)) + (R0 ? 0 : 6 * Math.sin(now * 0.06));
            if (!R0) p.sx += 0.015 * Math.sin(now * 0.09);
          }
          return p;
        }
        const s0 = standPose(to, act.start + tSplit, R0);
        if (el < tSurf) {
          // chute
          const u = (el - tSplit) / tFall;
          return {
            x: s0.x + 6 * u,
            y: lerp(s0.y, yDeep, inQuad(u)),
            rot: lerp(s0.rot, 22, u),
            sx: 0.94,
            sy: 1.08,
            fl: R0 ? 70 : 78 + 28 * Math.sin(5 * Math.PI * u),
            mood: "alarmed",
          };
        }
        // remontée puis flottaison, l'air dépité
        const u = clamp((el - tSurf) / tRise, 0, 1);
        const e = outCubic(u);
        const F = floatPose(to, now, R0);
        return {
          x: lerp(s0.x + 6, F.x, e),
          y: lerp(yDeep, F.y, R0 ? e : outBack(u, 1.6)),
          rot: lerp(22, F.rot, e),
          sx: 1,
          sy: 1,
          fl: lerp(78, F.fl, e),
          mood: u < 0.3 ? "alarmed" : "sad",
          ring: u > 0.12,
        };
      };
      return start(act);
    }

    function cashOut() {
      settle();
      if (fallen) {
        console.warn("Banquise scene.cashOut : le pingouin est à l'eau, rien à fêter.");
        return Promise.resolve();
      }
      const at = pos;
      const R0 = reducedMotion();
      const hops = R0
        ? [{ t0: 0, c: 0, air: 340, H: 16, land: 0 }]
        : [
            { t0: 0, c: 140, air: 430, H: 48, land: 170 },
            { t0: 740, c: 0, air: 290, H: 20, land: 190 },
          ];
      const [act, on] = newAction(R0 ? 620 : 1380, standPose(at, 0, true).x);
      const head = (now) => {
        const p = act.pose(Math.max(0, now - act.start), now);
        return { x: p.x, y: p.y - 60 };
      };
      on(0, () => {
        mood = "happy";
        celebrated = true;
        refresh();
      });
      if (R0) {
        on(60, (t, now) => celebrate(head(now).x, head(now).y, now, 5, 0, true), true);
      } else {
        on(355, (t, now) => celebrate(head(now).x, head(now).y, now, 8, 5, false), true);
        on(885, (t, now) => celebrate(head(now).x, head(now).y, now, 5, 0, false), true);
      }
      act.onEnd = () => {
        mood = "happy";
        celebrated = true;
        refresh();
      };
      act.pose = (el, now) => {
        const s = standPose(at, now, R0);
        const p = { x: s.x, y: s.y, rot: s.rot, sx: 1, sy: 1, fl: 34, mood: "happy" };
        for (const h of hops) {
          const t = el - h.t0;
          if (t < 0) break;
          if (t < h.c) {
            const c = outCubic(t / h.c);
            return { ...p, sx: 1 + 0.12 * c, sy: 1 - 0.18 * c, fl: 34 - 20 * c };
          }
          if (t < h.c + h.air) {
            const u = (t - h.c) / h.air;
            const st = R0 ? 0 : 0.15 * (1 - u) ** 2;
            return {
              ...p,
              y: s.y - h.H * 4 * u * (1 - u),
              rot: R0 ? 0 : 6 * Math.sin(2 * Math.PI * u),
              sx: 1 - st / 2,
              sy: 1 + st,
              fl: R0 ? 100 : 105 + 25 * Math.sin(el * 0.04),
            };
          }
          if (t < h.c + h.air + h.land) {
            const k = (t - h.c - h.air) / h.land;
            const sq = 0.22 * Math.exp(-3.4 * k) * Math.cos(3 * Math.PI * k);
            return { ...p, sx: 1 + sq * 0.6, sy: 1 - sq, fl: 60 - 26 * k };
          }
        }
        p.fl = R0 ? 34 : 34 + 10 * Math.sin(now * 0.012);
        return p;
      };
      return start(act);
    }

    // ---------- Démarrage ----------
    layout();
    labelsFitted = fitLabels();
    const onResize = () => {
      layout();
      if (!labelsFitted && cam.ready) labelsFitted = fitLabels();
      draw(performance.now());
    };
    if (typeof ResizeObserver === "function") new ResizeObserver(onResize).observe(container);
    else addEventListener("resize", onResize);
    if (mql) {
      // mouvement réduit désactivé à chaud : la boucle (endormie) repart
      if (mql.addEventListener) mql.addEventListener("change", ensureLoop);
      else if (mql.addListener) mql.addListener(ensureLoop);
    }
    reset();

    return { reset, jump, cashOut };
  };
})();
