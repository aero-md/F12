// Banquise : branchement DOM (HUD, mise, boutons, clavier). Logique dans game.js, animation dans scene.js.
(() => {
  "use strict";
  const B = globalThis.Banquise ?? {};
  const G = B.game;
  if (!G) {
    console.error("Banquise : js/game.js n'est pas chargé.");
    return;
  }

  const ANIM_TIMEOUT = 6000; // filet de sécurité si une promesse de la scène ne se résout jamais
  const $ = (id) => document.getElementById(id);
  const money = G.formatMoney;

  const el = {
    controls: $("controls"),
    balance: $("hud-balance"),
    stake: $("hud-stake"),
    n: $("hud-n"),
    count: $("hud-count"),
    mult: $("hud-mult"),
    survival: $("hud-survival"),
    cash: $("hud-cash"),
    next: $("hud-next"),
    message: $("message"),
    stakeForm: $("stake-form"),
    stakeInput: $("stake-input"),
    stakeError: $("stake-error"),
    chips: [...document.querySelectorAll("[data-stake]")],
    jump: $("btn-jump"),
    cashOut: $("btn-cash"),
    replay: $("btn-replay"),
    refill: $("btn-refill"),
  };

  const game = G.create();
  const labels = Array.from({ length: G.COUNT }, (_, i) => G.multiplierLabel(i + 1));
  const scene = makeScene();

  let busy = false; // animation en cours : tout est verrouillé
  let pendingView = null; // ce que le HUD montre pendant une animation (l'issue n'est pas encore révélée)
  let stakeError = null; // code d'erreur de la saisie, null si valide

  function makeScene() {
    const noop = { reset() {}, jump: () => Promise.resolve(), cashOut: () => Promise.resolve() };
    if (typeof B.createScene !== "function") {
      console.error("Banquise : js/scene.js n'est pas chargé, partie sans animation.");
      return noop;
    }
    try {
      return B.createScene($("scene"), { count: G.COUNT, labels });
    } catch (err) {
      console.error("Banquise : createScene a échoué, partie sans animation.", err);
      return noop;
    }
  }

  /** Attend une animation de la scène sans jamais bloquer l'UI (erreur ou promesse orpheline). */
  async function play(run) {
    let timer;
    const timeout = new Promise((resolve) => {
      timer = setTimeout(() => {
        console.warn(`Banquise : animation de la scène > ${ANIM_TIMEOUT} ms, on déverrouille.`);
        resolve();
      }, ANIM_TIMEOUT);
    });
    try {
      await Promise.race([Promise.resolve().then(run), timeout]);
    } catch (err) {
      console.error("Banquise : animation de la scène en échec.", err);
    } finally {
      clearTimeout(timer);
    }
  }

  // ---------- Mise ----------

  function stakeMessage(code, s) {
    switch (code) {
      case "empty":
        return "Indique une mise (1 $ minimum).";
      case "format":
        return "La mise est un nombre entier de dollars.";
      case "min":
        return "Mise minimale : 1 $.";
      case "max":
        return s.maxStake >= 1 ? `Mise maximale : ${money(s.maxStake * 100)}.` : "Solde insuffisant.";
      default:
        return "";
    }
  }

  function readStakeInput() {
    const text = el.stakeInput.value.replace(/[\s$]/g, "");
    if (text === "") return { error: "empty" };
    if (!/^\d{1,12}$/.test(text)) return { error: "format" };
    const dollars = Number(text);
    const error = game.checkStake(dollars);
    return error ? { error } : { dollars };
  }

  function onStakeInput() {
    if (busy || !game.snapshot().canEditStake) return;
    const r = readStakeInput();
    stakeError = r.error ?? null;
    if (!stakeError) game.setStake(r.dollars);
    render();
  }

  /** Recopie la mise du jeu dans la saisie (après Rejouer, recharge, raccourcis). */
  function syncStakeInput() {
    el.stakeInput.value = String(game.snapshot().stake);
    stakeError = null;
    if (game.snapshot().canEditStake) {
      // revalide contre le solde actuel
      const r = readStakeInput();
      stakeError = r.error ?? null;
    }
  }

  function adjustStake(kind) {
    const s = game.snapshot();
    if (busy || !s.canEditStake || s.maxStake < 1) return;
    const cur = Math.min(s.stake, s.maxStake);
    const wanted = kind === "half" ? Math.floor(cur / 2) : kind === "double" ? cur * 2 : s.maxStake;
    game.setStake(Math.min(Math.max(wanted, 1), s.maxStake));
    syncStakeInput();
    render();
  }

  // ---------- Actions ----------

  const canJumpNow = (s) => !busy && s.canJump && (s.status !== "ready" || stakeError === null);

  /** Verrouille tout pendant fn ; rend le focus si l'action venait d'un bouton activé au clavier. */
  async function locked(fn, refocus) {
    if (busy) return;
    busy = true;
    try {
      await fn();
    } finally {
      busy = false;
      pendingView = null;
      render();
      focusAfter(refocus);
    }
  }

  /** Remet le focus sur le bouton d'origine s'il est encore utilisable, sinon sur l'action suivante logique. */
  function focusAfter(button) {
    if (!button) return;
    const usable = (b) => !b.hidden && !b.disabled;
    (usable(button) ? button : [el.replay, el.refill, el.jump, el.cashOut].find(usable))?.focus();
  }

  function onJump(refocus = null) {
    const before = game.snapshot();
    if (!canJumpNow(before)) return;
    return locked(async () => {
      let res;
      try {
        res = game.jump(); // tirage au clic, avant l'animation
      } catch (err) {
        console.error(err);
        setMessage("Tirage impossible : le générateur aléatoire du navigateur est indisponible.", "error");
        return;
      }
      // Pendant le saut : mise débitée, mais issue cachée.
      pendingView = {
        ...before,
        status: "playing",
        balance: before.status === "ready" ? before.balance - before.stakeCents : before.balance,
        canCashOut: false,
      };
      setMessage(`Saut vers l'iceberg ${res.to}…`, "info");
      render();
      await play(() => scene.jump(res.to, res.breaks));
      if (res.status === "won") await play(() => scene.cashOut());

      const s = game.snapshot();
      if (s.status !== res.status) return; // encaissé entre-temps (pagehide puis retour bfcache)
      if (res.status === "lost") {
        setMessage(`Plouf ! L'iceberg ${res.to} a cédé : mise de ${money(s.stakeCents)} perdue.`, "lost");
      } else if (res.status === "won") {
        setMessage(
          `Traversée réussie ! Encaissement automatique ${G.multiplierLabel(res.n)} : ${money(res.payout)} (+${money(res.payout - s.stakeCents)}).`,
          "won",
        );
      } else {
        setMessage(`Ça tient ! ${money(s.cashValue)} en jeu. Encore un saut, ou on encaisse ?`, "info");
      }
    }, refocus);
  }

  function onCashOut(refocus = null) {
    const before = game.snapshot();
    if (busy || !before.canCashOut) return;
    return locked(async () => {
      const res = game.cashOut();
      pendingView = { ...before, canCashOut: false };
      render();
      await play(() => scene.cashOut());
      setMessage(
        `Encaissé ${G.multiplierLabel(res.n)} : ${money(res.payout)} (+${money(res.payout - before.stakeCents)}).`,
        "cashed",
      );
    }, refocus);
  }

  function onReplay(refocus = null) {
    if (busy || !G.isTerminal(game.snapshot().status)) return;
    game.newRound();
    scene.reset();
    syncStakeInput();
    setMessage(readyMessage(), "info");
    render();
    focusAfter(refocus);
  }

  function onRefill(refocus = null) {
    const s = game.snapshot();
    if (busy || !s.canRefill) return;
    game.refill();
    if (G.isTerminal(s.status)) {
      game.newRound();
      scene.reset();
    }
    syncStakeInput();
    setMessage(`Solde rechargé : ${money(G.START_BALANCE)}.`, "info");
    render();
    focusAfter(refocus);
  }

  // ---------- Affichage ----------

  function readyMessage() {
    return game.snapshot().canRefill ? "Solde insuffisant : recharge pour rejouer." : "Choisis ta mise, puis saute !";
  }

  function setMessage(text, tone = "info") {
    el.message.textContent = text;
    el.message.dataset.tone = tone;
  }

  function render() {
    const s = game.snapshot();
    const v = pendingView ?? s;
    const live = v.status === "ready" || v.status === "playing";

    el.balance.textContent = money(v.balance);
    el.stake.textContent = v.status === "ready" && stakeError ? "—" : money(v.stakeCents);
    el.n.textContent = String(v.n);
    el.count.textContent = String(v.count);
    el.mult.textContent = G.multiplierLabel(v.n);
    el.survival.textContent = live ? G.formatPercent(G.survival()) : "—";
    el.cash.textContent = v.cashValue > 0 ? money(v.cashValue) : "—";
    el.next.textContent = live && !(v.status === "ready" && stakeError) ? money(v.nextValue) : "—";

    // Mise
    const editable = !busy && s.canEditStake;
    el.stakeInput.disabled = !editable;
    for (const chip of el.chips) chip.disabled = !editable || s.maxStake < 1;
    el.stakeInput.setAttribute("aria-invalid", String(editable && stakeError !== null));
    el.stakeError.textContent = editable && stakeError ? stakeMessage(stakeError, s) : "";

    // Boutons
    el.jump.hidden = !live;
    el.cashOut.hidden = !live;
    el.replay.hidden = live;
    el.refill.hidden = busy || !s.canRefill;
    el.jump.disabled = !canJumpNow(s);
    el.cashOut.disabled = busy || !v.canCashOut;
    el.cashOut.textContent = v.canCashOut ? `Encaisser ${money(v.cashValue)}` : "Encaisser";
    el.replay.disabled = busy;
    el.refill.disabled = busy;
    el.controls.setAttribute("aria-busy", String(busy));
    document.body.dataset.status = v.status;
  }

  // ---------- Événements ----------

  /**
   * Clic souris/tactile : on rend le focus à la page pour que Espace/Entrée restent des raccourcis
   * (sinon Entrée réactiverait « Sauter » au lieu d'encaisser). Activation clavier : on garde le focus.
   */
  function onPress(button, action) {
    button.addEventListener("click", (e) => {
      const viaPointer = e.detail > 0;
      if (viaPointer) button.blur();
      action(viaPointer ? null : button);
    });
  }

  onPress(el.jump, onJump);
  onPress(el.cashOut, onCashOut);
  onPress(el.replay, onReplay);
  onPress(el.refill, onRefill);
  for (const chip of el.chips) onPress(chip, () => adjustStake(chip.dataset.stake));

  el.stakeInput.addEventListener("input", onStakeInput);
  el.stakeForm.addEventListener("submit", (e) => {
    e.preventDefault(); // Entrée dans la saisie : on valide et on rend la main aux raccourcis
    if (!stakeError) {
      syncStakeInput();
      el.stakeInput.blur();
    }
    render();
  });

  // Raccourcis : seulement quand le focus n'est ni dans la saisie ni sur un contrôle
  // (un bouton focalisé au clavier garde son comportement natif : Espace/Entrée l'activent).
  const isControl = (t) => t instanceof Element && t.closest("input, textarea, select, button, a[href], [contenteditable]");

  document.addEventListener("keydown", (e) => {
    const space = e.key === " " || e.code === "Space";
    const enter = e.key === "Enter";
    if ((!space && !enter) || e.ctrlKey || e.metaKey || e.altKey || isControl(e.target)) return;
    e.preventDefault(); // pas de défilement de page sur Espace
    if (e.repeat || busy) return; // Espace maintenu ne doit pas enchaîner les sauts
    const s = game.snapshot();
    if (space) onJump();
    else if (s.canCashOut) onCashOut();
    else if (G.isTerminal(s.status)) onReplay();
  });

  // Quitter la page en pleine partie : on encaisse plutôt que de perdre le pot (l'espérance est la même).
  window.addEventListener("pagehide", () => {
    if (game.snapshot().canCashOut) {
      const res = game.cashOut();
      setMessage(`Encaissé automatiquement en quittant la page : ${money(res.payout)}.`, "cashed");
    }
  });
  window.addEventListener("pageshow", (e) => {
    if (e.persisted) render(); // retour depuis le cache avant/arrière
  });

  // ---------- Démarrage ----------

  syncStakeInput();
  setMessage(readyMessage(), "info");
  render();
})();
