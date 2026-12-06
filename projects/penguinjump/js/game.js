// Banquise : logique pure du jeu, sans DOM.
// Script classique (pas de module ES) : s'accroche à globalThis.Banquise.game.
// Tous les montants sont en centimes entiers ; la mise est en dollars entiers.
(() => {
  "use strict";
  const B = (globalThis.Banquise ??= {});

  const COUNT = 7; // nombre d'icebergs
  const START_BALANCE = 100000; // 1 000 $
  const DEFAULT_STAKE = 10; // dollars
  const STORAGE_KEY = "banquise.balance";
  const BREAK_NUM = 1; // p(cassure) = BREAK_NUM / BREAK_DEN
  const BREAK_DEN = 3;
  const UINT32_RANGE = 2 ** 32;
  const MAX_REJECTIONS = 64; // proba d'en arriver là avec un vrai RNG : ~2^-2000
  const NBSP = " ";

  const STATUSES = ["ready", "playing", "lost", "won", "cashed"];
  const TERMINAL = new Set(["lost", "won", "cashed"]);

  const fail = (code, message) => Object.assign(new Error(message), { code });

  function assertJumps(n) {
    if (!Number.isInteger(n) || n < 0 || n > COUNT) throw fail("range", `n hors bornes : ${n}`);
  }

  // ---------- Maths ----------

  /** Multiplicateur après n sauts réussis : 1,5ⁿ = 3ⁿ / 2ⁿ (exact en flottant pour n ≤ 7). */
  function multiplier(n) {
    assertJumps(n);
    return 3 ** n / 2 ** n;
  }

  /** Gain en centimes : round(mise × 1,5ⁿ), calculé exactement en BigInt, arrondi au demi supérieur. */
  function payout(stakeCents, n) {
    assertJumps(n);
    if (!Number.isSafeInteger(stakeCents) || stakeCents < 0) throw fail("range", `mise invalide : ${stakeCents}`);
    const num = BigInt(stakeCents) * 3n ** BigInt(n);
    const den = 2n ** BigInt(n);
    return Number((2n * num + den) / (2n * den));
  }

  /** Probabilité de survie d'un saut (2/3). */
  const survival = () => (BREAK_DEN - BREAK_NUM) / BREAK_DEN;

  // ---------- Formatage (fr) ----------

  /** "×1,50", "×17,09" : multiplicateur arrondi au centième. */
  function multiplierLabel(n) {
    const h = payout(100, n);
    return `×${Math.floor(h / 100)},${String(h % 100).padStart(2, "0")}`;
  }

  /** 100000 → "1 000 $", 101250 → "1 012,50 $" (espaces insécables, centimes seulement s'il y en a). */
  function formatMoney(cents) {
    if (!Number.isSafeInteger(cents)) throw fail("range", `montant invalide : ${cents}`);
    const abs = Math.abs(cents);
    const dollars = String(Math.floor(abs / 100)).replace(/\B(?=(\d{3})+(?!\d))/g, NBSP);
    const rest = abs % 100;
    return `${cents < 0 ? "-" : ""}${dollars}${rest ? "," + String(rest).padStart(2, "0") : ""}${NBSP}$`;
  }

  /** 2/3 → "66,7 %". */
  function formatPercent(ratio, digits = 1) {
    const f = 10 ** digits;
    return `${(Math.round(ratio * 100 * f) / f).toFixed(digits).replace(".", ",")}${NBSP}%`;
  }

  // ---------- Hasard ----------

  /** Source par défaut : un entier 32 bits tiré par crypto.getRandomValues à chaque appel (pas de réserve). */
  function cryptoUint32() {
    const c = globalThis.crypto;
    if (!c || typeof c.getRandomValues !== "function") throw fail("rng", "crypto.getRandomValues indisponible");
    return c.getRandomValues(new Uint32Array(1))[0];
  }

  /** Entier uniforme dans [0, n), sans biais de modulo : on rejette les tirages ≥ plus grand multiple de n. */
  function randomBelow(n, next = cryptoUint32) {
    if (!Number.isInteger(n) || n < 1 || n > UINT32_RANGE) throw fail("range", `borne invalide : ${n}`);
    const limit = UINT32_RANGE - (UINT32_RANGE % n);
    for (let i = 0; i < MAX_REJECTIONS; i++) {
      const x = next();
      if (!Number.isInteger(x) || x < 0 || x >= UINT32_RANGE) throw fail("rng", `le RNG doit rendre un entier 32 bits non signé, reçu ${x}`);
      if (x < limit) return x % n;
    }
    throw fail("rng", "trop de tirages rejetés : RNG suspect");
  }

  /** true si l'iceberg cède (p = 1/3). */
  const drawBreak = (next = cryptoUint32) => randomBelow(BREAK_DEN, next) < BREAK_NUM;

  // ---------- Persistance ----------

  function resolveStorage(storage) {
    if (storage !== undefined) return storage; // null = pas de persistance
    try {
      const ls = globalThis.localStorage; // peut lever (file:// bloqué, cookies désactivés…)
      return ls && typeof ls.getItem === "function" ? ls : null;
    } catch {
      return null;
    }
  }

  function loadBalance(storage) {
    let raw = null;
    try {
      raw = storage ? storage.getItem(STORAGE_KEY) : null;
    } catch {
      raw = null;
    }
    // Valeur absente ou corrompue → solde de départ.
    return typeof raw === "string" && /^\d{1,15}$/.test(raw) ? Number(raw) : START_BALANCE;
  }

  // ---------- Partie ----------

  /**
   * Crée une partie.
   * options.rng     : () => entier 32 bits non signé (défaut : crypto.getRandomValues).
   * options.storage : objet { getItem, setItem } ; null = aucune persistance ; défaut = localStorage s'il existe.
   * options.balance : solde initial en centimes (sinon lu dans le stockage).
   */
  function create({ rng = cryptoUint32, storage, balance } = {}) {
    if (typeof rng !== "function") throw fail("rng", "rng doit être une fonction");
    const store = resolveStorage(storage);
    let bal = balance ?? loadBalance(store);
    if (!Number.isSafeInteger(bal) || bal < 0) throw fail("range", `solde invalide : ${bal}`);

    const maxStake = () => Math.floor(bal / 100);
    let stake = Math.max(1, Math.min(DEFAULT_STAKE, maxStake()));
    let status = "ready";
    let n = 0;
    let lastPayout = 0;

    const save = () => {
      try {
        store?.setItem(STORAGE_KEY, String(bal));
      } catch {
        /* stockage plein ou interdit : on continue sans persister */
      }
    };

    /** null si la mise (dollars) est jouable, sinon "format" | "min" | "max". */
    function checkStake(dollars) {
      if (!Number.isSafeInteger(dollars)) return "format";
      if (dollars < 1) return "min";
      if (dollars > maxStake()) return "max";
      return null;
    }

    const canRefill = () => status !== "playing" && bal < 100;
    const canJump = () => status === "playing" || (status === "ready" && checkStake(stake) === null);
    const canCashOut = () => status === "playing" && n > 0;

    function setStake(dollars) {
      if (status !== "ready") throw fail("state", `mise verrouillée (${status})`);
      const err = checkStake(dollars);
      if (err) throw fail(err, `mise refusée (${err}) : ${dollars}`);
      stake = dollars;
    }

    /** Tire au sort puis applique : { to, breaks, status, n, payout }. Le 1er saut débite la mise. */
    function jump() {
      if (!canJump()) throw fail("state", `saut impossible (${status}, mise ${stake} $)`);
      const breaks = drawBreak(rng); // tirage d'abord : si la source échoue, rien n'a bougé
      if (status === "ready") {
        bal -= stake * 100;
        status = "playing";
        n = 0;
      }
      const to = n + 1;
      lastPayout = 0;
      if (breaks) {
        status = "lost";
      } else {
        n = to;
        if (n === COUNT) {
          lastPayout = payout(stake * 100, n);
          bal += lastPayout;
          status = "won";
        }
      }
      save();
      return { to, breaks, status, n, payout: lastPayout };
    }

    /** Encaisse mise × 1,5ⁿ (n ≥ 1) : { payout, n }. */
    function cashOut() {
      if (!canCashOut()) throw fail("state", `encaissement impossible (${status}, n = ${n})`);
      lastPayout = payout(stake * 100, n);
      bal += lastPayout;
      status = "cashed";
      save();
      return { payout: lastPayout, n };
    }

    /** Fin de partie → prêt. La mise est ramenée au solde si besoin. */
    function newRound() {
      if (status === "ready") return;
      if (!TERMINAL.has(status)) throw fail("state", `partie en cours (${status})`);
      status = "ready";
      n = 0;
      lastPayout = 0;
      if (maxStake() >= 1 && stake > maxStake()) stake = maxStake();
    }

    /** Solde < 1 $ (mise minimale impossible), hors partie en cours → 1 000 $. */
    function refill() {
      if (!canRefill()) throw fail("state", "recharge possible seulement quand le solde est sous 1 $, hors partie");
      bal = START_BALANCE;
      stake = DEFAULT_STAKE;
      save();
    }

    function snapshot() {
      const live = status === "ready" || status === "playing";
      return {
        status,
        balance: bal,
        stake,
        stakeCents: stake * 100,
        maxStake: maxStake(),
        n,
        count: COUNT,
        multiplier: multiplier(n),
        cashValue: canCashOut() ? payout(stake * 100, n) : 0,
        nextValue: live && n < COUNT ? payout(stake * 100, n + 1) : 0,
        survival: live ? survival() : 0,
        lastPayout,
        canEditStake: status === "ready",
        canJump: canJump(),
        canCashOut: canCashOut(),
        canRefill: canRefill(),
      };
    }

    save(); // normalise une valeur corrompue
    return { snapshot, checkStake, setStake, jump, cashOut, newRound, refill };
  }

  B.game = Object.freeze({
    COUNT,
    START_BALANCE,
    DEFAULT_STAKE,
    STORAGE_KEY,
    BREAK_NUM,
    BREAK_DEN,
    STATUSES,
    isTerminal: (status) => TERMINAL.has(status),
    multiplier,
    payout,
    survival,
    multiplierLabel,
    formatMoney,
    formatPercent,
    cryptoUint32,
    randomBelow,
    drawBreak,
    create,
  });
})();
