// Le mini-jeu caché derrière F12 : un casse-brique joué dans la console du
// navigateur. `play` le lance, `quit` l'arrête.
//
// Chaque image est un console.clear() suivi d'un console.log() : un seul
// caractère, dont le style `%c` dessine tout le plateau en dégradés CSS.
// Trois contraintes, mesurées dans les vrais outils de développement :
//   - la console garde le focus clavier, la page ne reçoit aucune touche. La
//     souris au-dessus de la page, elle, passe toujours : c'est elle qui joue.
//   - Chromium regroupe ses affichages : effacer plus de dix fois par seconde
//     laisse la console vide une image sur deux. Firefox tient un peu plus.
//   - Firefox ignore un style de plus de 10 000 caractères. Une brique en coûte
//     environ 75 : rester sous la centaine par niveau.

(() => {
  'use strict';

  const FRAME_MS = /\bFirefox\//.test(navigator.userAgent) ? 66 : 100;
  const BEST_KEY = 'home.breakout.best';

  const W = 424;
  const H = 300;
  const CELL_W = 24;
  const CELL_H = 14;
  const LEFT = 8;
  const TOP = 24;
  const BRICK_W = CELL_W - 2;
  const BRICK_H = CELL_H - 2;
  const PAD_W = 76;
  const PAD_H = 12;
  const PAD_Y = H - 22;
  const R = 5;
  const LIVES = 3;

  // ---------- textes ----------

  const TEXT =
    document.documentElement.lang === 'fr'
      ? {
          hello: 'Tu as appuyé sur F12. Fallait bien que ça serve.',
          start: 'Tape play puis Entrée.',
          ready: 'Passe la souris sur la page pour lancer la balle.',
          playing: 'Raquette : la souris, sur la page. Pour arrêter : quit',
          paused: 'Pause. P pour reprendre.',
          level: 'Niveau {n} !',
          lost: 'Raté.',
          over: 'Perdu. Tape play pour la revanche.',
          record: 'Perdu, mais nouveau record. Tape play pour faire mieux.',
          bye: 'Tu peux retourner inspecter le code.',
        }
      : {
          hello: 'You pressed F12. It had to be good for something.',
          start: 'Type play and press Enter.',
          ready: 'Move your mouse over the page to launch the ball.',
          playing: 'Paddle: your mouse, over the page. To stop: quit',
          paused: 'Paused. Press P to resume.',
          level: 'Level {n}!',
          lost: 'Missed.',
          over: 'Game over. Type play for a rematch.',
          record: 'Game over, but that is a new record. Type play to beat it.',
          bye: 'Back to inspecting the code, then.',
        };

  // ---------- niveaux ----------

  // Les matières du titre (logo.js) : jour, corps, ombre. La pierre encaisse
  // deux coups : elle se fend (s) avant de casser.
  const BRICK = {
    D: ['#d3a274', '#976744', '#5c3a22'],
    W: ['#e0b074', '#b78049', '#5a3719'],
    S: ['#c9cdda', '#8b8f9f', '#4c4f5c'],
    s: ['#8b8f9f', '#5f6373', '#33353f'],
    G: ['#5be08a', '#22ad52', '#0f7436'],
    R: ['#ff9aa6', '#ff5a6e', '#a82a3c'],
    Y: ['#fff0a8', '#ffd84a', '#b98a12'],
  };

  // 17 colonnes.
  const LEVELS = [
    [
      '.DDDDD..W..SSSSS.',
      '.DD....WW.....SS.',
      '.DD.....W.....SS.',
      '.DDDD...W..SSSSS.',
      '.DD.....W..SS....',
      '.DD.....W..SS....',
      '.DD....WWW.SSSSS.',
    ],
    [
      '......GGGGG......',
      '....GGGGGGGGG....',
      '...GGRGGGGGRGG...',
      '....GGGGRGGGG....',
      '.......WWW.......',
      '.......WWW.......',
      'SDDDDDDDDDDDDDDDS',
    ],
    [
      '...RRR.....RRR...',
      '..RYYRR...RRRRR..',
      '..RYRRRRRRRRRRR..',
      '...RRRRRRRRRRR...',
      '.....RRRRRRR.....',
      '.......RRR.......',
      'SSSS....R....SSSS',
    ],
  ];

  const build = (n) =>
    LEVELS[(n - 1) % LEVELS.length].flatMap((row, j) =>
      [...row].flatMap((kind, i) => (kind === '.' ? [] : [{ kind, x: LEFT + i * CELL_W + 1, y: TOP + j * CELL_H + 1 }])),
    );

  // ---------- partie ----------

  let best = 0;
  try {
    best = Number(localStorage.getItem(BEST_KEY)) || 0;
  } catch {}

  // off → ready (balle posée) → play ⇄ pause → over
  const g = { phase: 'off' };
  const keys = { left: false, right: false };

  function newGame() {
    Object.assign(g, { level: 1, lives: LIVES, score: 0, pad: W / 2, bricks: build(1), record: false });
    keys.left = keys.right = false;
    ready('', Infinity);
  }

  /** Pose la balle sur la raquette. `serveIn` : départ dans tant de ms ; infini, au premier geste. */
  function ready(note, serveIn) {
    Object.assign(g, { phase: 'ready', note, serveIn, vx: 0, vy: 0, trail: [], dirty: true });
    stick();
  }

  function stick() {
    g.x = g.pad;
    g.y = PAD_Y - R;
  }

  const speed0 = () => Math.min(270, 185 + g.level * 15);

  function launch(angle) {
    const v = Math.min(330, Math.max(speed0(), Math.hypot(g.vx, g.vy) * 1.02));
    g.vx = Math.sin(angle) * v;
    g.vy = -Math.cos(angle) * v;
  }

  function movePad(x) {
    const pad = Math.min(W - PAD_W / 2, Math.max(PAD_W / 2, x));
    if (pad === g.pad) return;
    g.pad = pad;
    g.dirty = true;
    if (g.phase === 'ready') {
      stick();
      g.serveIn = Math.min(g.serveIn, 700);
    }
  }

  /** Casse la brique touchée et renvoie la balle par le côté où elle mord le moins. */
  function hitBrick() {
    for (let i = 0; i < g.bricks.length; i++) {
      const b = g.bricks[i];
      const nx = Math.min(b.x + BRICK_W, Math.max(b.x, g.x));
      const ny = Math.min(b.y + BRICK_H, Math.max(b.y, g.y));
      if ((g.x - nx) ** 2 + (g.y - ny) ** 2 > R * R) continue;

      const dx = g.x - (b.x + BRICK_W / 2);
      const dy = g.y - (b.y + BRICK_H / 2);
      const overX = BRICK_W / 2 + R - Math.abs(dx);
      const overY = BRICK_H / 2 + R - Math.abs(dy);
      if (overX < overY) {
        g.vx = Math.abs(g.vx) * Math.sign(dx || -g.vx);
        g.x += overX * Math.sign(dx || -g.vx);
      } else {
        g.vy = Math.abs(g.vy) * Math.sign(dy || -g.vy);
        g.y += overY * Math.sign(dy || -g.vy);
      }

      g.score += 10 * g.level;
      if (b.kind === 'S') b.kind = 's';
      else g.bricks.splice(i, 1);
      return;
    }
  }

  function move(dt) {
    g.x += g.vx * dt;
    g.y += g.vy * dt;

    if (g.x < R) [g.x, g.vx] = [R, Math.abs(g.vx)];
    if (g.x > W - R) [g.x, g.vx] = [W - R, -Math.abs(g.vx)];
    if (g.y < R) [g.y, g.vy] = [R, Math.abs(g.vy)];

    hitBrick();

    const off = g.x - g.pad;
    if (g.vy > 0 && g.y > PAD_Y - R && g.y < PAD_Y + PAD_H && Math.abs(off) < PAD_W / 2 + R) {
      g.y = PAD_Y - R;
      // 60° au plus : la balle garde toujours de quoi monter et descendre.
      launch(Math.max(-1, Math.min(1, off / (PAD_W / 2))) * (Math.PI / 3));
    }
  }

  function step(dt) {
    const dir = keys.right - keys.left;
    if (dir && g.phase !== 'pause') movePad(g.pad + dir * 420 * dt);

    if (g.phase === 'ready') {
      g.serveIn -= dt * 1000;
      if (g.serveIn > 0) return;
      g.phase = 'play';
      g.note = '';
      launch((Math.random() < 0.5 ? -1 : 1) * (0.25 + Math.random() * 0.35));
    }
    if (g.phase !== 'play') return;

    g.dirty = true;
    const n = Math.max(1, Math.ceil((Math.hypot(g.vx, g.vy) * dt) / 3));
    for (let i = 0; i < n; i++) {
      move(dt / n);
      if (!g.bricks.length) {
        g.level++;
        g.bricks = build(g.level);
        ready(TEXT.level.replace('{n}', g.level), 1500);
        return;
      }
      if (g.y > H + R) {
        g.lives--;
        if (g.lives > 0) ready(TEXT.lost, 1200);
        else over();
        return;
      }
    }
  }

  function over() {
    g.phase = 'over';
    g.trail = [];
    g.record = g.score > best;
    if (!g.record) return;
    best = g.score;
    try {
      localStorage.setItem(BEST_KEY, String(best));
    } catch {}
  }

  // ---------- rendu ----------

  const bar = ([light, body, dark], x, y, w, h) =>
    `linear-gradient(${light} 2px,${body} 0 ${h - 2}px,${dark} 0)${Math.round(x)}px ${Math.round(y)}px/${w}px ${h}px`;
  const dot = (color, x, y, r) =>
    `radial-gradient(${color} ${r - 1}px,transparent ${r}px)${Math.round(x - r)}px ${Math.round(y - r)}px/${2 * r}px ${2 * r}px`;

  function board() {
    const layers = [];
    if (g.phase !== 'over') layers.push(dot('#fff', g.x, g.y, R));
    layers.push(bar(BRICK.G, g.pad - PAD_W / 2, PAD_Y, PAD_W, PAD_H));
    // À dix images par seconde, la traînée montre d'où vient la balle.
    g.trail.forEach(([x, y], i) => layers.push(dot(`rgba(255,255,255,${0.12 + i * 0.08})`, x, y, R - 1)));
    for (const b of g.bricks) layers.push(bar(BRICK[b.kind], b.x, b.y, BRICK_W, BRICK_H));
    layers.push('linear-gradient(#2a35e8,#5d8cff 70%,#a5d0ff)');
    return (
      `font-size:0;line-height:0;display:inline-block;padding:${H / 2}px ${W / 2}px;border-radius:8px;` +
      `background:${layers.join(',')};background-repeat:no-repeat`
    );
  }

  const FONT = 'font:bold 14px/24px ui-monospace,Consolas,Menlo,monospace;';
  const HEART = `${FONT}color:#ff5a6e`;
  const SCORE = `${FONT}color:#e0a800`;
  const HINT = 'font:13px/20px ui-monospace,Consolas,Menlo,monospace;color:#8b8f9f';

  function hint() {
    if (g.note) return g.note;
    if (g.phase === 'ready') return TEXT.ready;
    if (g.phase === 'pause') return TEXT.paused;
    if (g.phase === 'over') return g.record ? TEXT.record : TEXT.over;
    return TEXT.playing;
  }

  function paint() {
    const hearts = '♥'.repeat(g.lives) + '♡'.repeat(LIVES - g.lives);
    console.clear();
    console.log(
      `%c %c\n%c${hearts}%c   ${g.score}   ★ ${Math.max(best, g.score)}\n%c${hint()}`,
      board(),
      '',
      HEART,
      SCORE,
      HINT,
    );
  }

  /** L'affiche laissée dans la console : le premier niveau et le mode d'emploi. */
  function poster(line) {
    newGame();
    g.phase = 'off';
    console.log(`%c %c\n%c${line}\n%c${TEXT.start}`, board(), '', SCORE, HINT);
  }

  // ---------- boucle ----------

  let raf = 0;
  let last = 0;
  let painted = 0;

  function tick(now) {
    const dt = last ? Math.min(0.05, (now - last) / 1000) : 0;
    last = now;
    step(dt);
    if (g.dirty && now - painted >= FRAME_MS) {
      painted = now;
      g.dirty = false;
      paint();
      if (g.phase === 'play') g.trail = [...g.trail, [g.x, g.y]].slice(-3);
    }
    // Une fois l'écran de fin affiché, plus rien ne tourne.
    if (g.phase === 'over' && !g.dirty) return stop();
    raf = requestAnimationFrame(tick);
  }

  function stop() {
    cancelAnimationFrame(raf);
    raf = last = 0;
    g.phase = 'off';
  }

  function play() {
    stop();
    newGame();
    raf = requestAnimationFrame(tick);
  }

  function quit() {
    if (g.phase === 'off') return;
    stop();
    console.clear();
    poster(TEXT.bye);
  }

  // Des accesseurs : `play` suffit, `play()` marche aussi.
  for (const [name, run] of Object.entries({ play, quit })) {
    Object.defineProperty(window, name, {
      configurable: true,
      get() {
        run();
        return () => {};
      },
    });
  }

  // ---------- commandes sur la page ----------

  addEventListener('pointermove', (e) => {
    if (e.pointerType !== 'mouse' || (g.phase !== 'ready' && g.phase !== 'play')) return;
    // Un peu plus que la largeur de la page : les bords restent atteignables sans en sortir.
    movePad(W / 2 + (e.clientX / innerWidth - 0.5) * W * 1.15);
  });

  const ARROWS = { ArrowLeft: 'left', ArrowRight: 'right' };

  addEventListener('keydown', (e) => {
    if (g.phase === 'off' || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key in ARROWS) {
      keys[ARROWS[e.key]] = true;
      e.preventDefault();
    } else if (e.key === 'Escape') {
      quit();
    } else if (e.key.toLowerCase() === 'p' && (g.phase === 'play' || g.phase === 'pause')) {
      g.phase = g.phase === 'play' ? 'pause' : 'play';
      g.dirty = true;
    }
  });
  addEventListener('keyup', (e) => {
    if (e.key in ARROWS) keys[ARROWS[e.key]] = false;
  });
  // Passer dans la console avale le keyup : sans ça, la raquette partirait toute seule.
  addEventListener('blur', () => {
    keys.left = keys.right = false;
  });

  poster(TEXT.hello);
})();
