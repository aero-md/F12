import { describe, expect, test } from "bun:test";
import "../js/game.js"; // script classique : s'accroche à globalThis.Banquise

const G = globalThis.Banquise.game;

// ---------- Outils ----------

/** RNG scripté : rend les valeurs dans l'ordre, puis échoue. 0 → l'iceberg cède, 1 → il tient. */
function scripted(...values) {
  let i = 0;
  return () => {
    if (i >= values.length) throw new Error("RNG scripté épuisé");
    return values[i++];
  };
}
const HOLD = 1;
const BREAK = 0;

/** mulberry32 : RNG 32 bits seedé, déterministe. */
function seeded(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/** Stockage factice façon localStorage. */
function memoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    map,
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
  };
}

const newGame = (opts = {}) => G.create({ storage: null, ...opts });

// ---------- Multiplicateurs ----------

describe("multiplicateurs", () => {
  test("1,5ⁿ exact pour n = 0…7", () => {
    const expected = [1, 1.5, 2.25, 3.375, 5.0625, 7.59375, 11.390625, 17.0859375];
    expected.forEach((m, n) => expect(G.multiplier(n)).toBe(m));
  });

  test("libellés des icebergs", () => {
    const labels = Array.from({ length: G.COUNT }, (_, i) => G.multiplierLabel(i + 1));
    expect(labels).toEqual(["×1,50", "×2,25", "×3,38", "×5,06", "×7,59", "×11,39", "×17,09"]);
    expect(G.multiplierLabel(0)).toBe("×1,00");
  });

  test("gain = round(mise × 1,5ⁿ) en centimes", () => {
    expect([0, 1, 2, 3, 4, 5, 6, 7].map((n) => G.payout(1000, n))).toEqual([
      1000, 1500, 2250, 3375, 5063, 7594, 11391, 17086,
    ]);
    expect(G.payout(100, 3)).toBe(338); // 337,5 → arrondi au demi supérieur
    expect(G.payout(100000, 7)).toBe(1708594); // 1 000 $ × 17,0859375
    expect(() => G.payout(100, 8)).toThrow();
    expect(() => G.payout(1.5, 1)).toThrow();
  });

  test("formatage fr", () => {
    const nb = " ";
    expect(G.formatMoney(100000)).toBe(`1${nb}000${nb}$`);
    expect(G.formatMoney(101250)).toBe(`1${nb}012,50${nb}$`);
    expect(G.formatMoney(5)).toBe(`0,05${nb}$`);
    expect(G.formatMoney(0)).toBe(`0${nb}$`);
    expect(G.formatMoney(123456789)).toBe(`1${nb}234${nb}567,89${nb}$`);
    expect(G.formatPercent(G.survival())).toBe(`66,7${nb}%`);
  });
});

// ---------- Solde et machine à états ----------

describe("flux du solde", () => {
  test("état initial : 1 000 $, prêt, encaissement impossible", () => {
    const g = newGame();
    const s = g.snapshot();
    expect(s.balance).toBe(100000);
    expect(s.status).toBe("ready");
    expect(s.n).toBe(0);
    expect(s.canCashOut).toBe(false);
    expect(s.canEditStake).toBe(true);
    expect(() => g.cashOut()).toThrow();
  });

  test("le premier saut débite la mise, les suivants non", () => {
    const g = newGame({ rng: scripted(HOLD, HOLD) });
    g.setStake(10);
    expect(g.jump()).toEqual({ to: 1, breaks: false, status: "playing", n: 1, payout: 0 });
    expect(g.snapshot().balance).toBe(99000);
    g.jump();
    expect(g.snapshot().balance).toBe(99000);
    expect(g.snapshot().n).toBe(2);
    expect(g.snapshot().cashValue).toBe(2250);
    expect(g.snapshot().nextValue).toBe(3375);
  });

  test("mise verrouillée pendant la partie", () => {
    const g = newGame({ rng: scripted(HOLD) });
    g.jump();
    expect(g.snapshot().canEditStake).toBe(false);
    expect(() => g.setStake(20)).toThrow();
    expect(() => g.newRound()).toThrow();
  });

  test("perte : la mise est perdue, le reste intact", () => {
    const g = newGame({ rng: scripted(HOLD, HOLD, BREAK) });
    g.setStake(10);
    g.jump();
    g.jump();
    expect(g.jump()).toEqual({ to: 3, breaks: true, status: "lost", n: 2, payout: 0 });
    expect(g.snapshot().balance).toBe(99000);
    expect(g.snapshot().canCashOut).toBe(false);
    expect(() => g.jump()).toThrow();
    expect(() => g.cashOut()).toThrow();
  });

  test("perte dès le premier saut", () => {
    const g = newGame({ rng: scripted(BREAK) });
    g.setStake(250);
    expect(g.jump().status).toBe("lost");
    expect(g.snapshot().balance).toBe(75000);
  });

  test("encaissement après 2 sauts : mise × 2,25", () => {
    const g = newGame({ rng: scripted(HOLD, HOLD) });
    g.setStake(10);
    g.jump();
    g.jump();
    expect(g.cashOut()).toEqual({ payout: 2250, n: 2 });
    const s = g.snapshot();
    expect(s.status).toBe("cashed");
    expect(s.balance).toBe(100000 - 1000 + 2250);
    expect(s.lastPayout).toBe(2250);
  });

  test("7e iceberg : gain automatique à ×17,0859375", () => {
    const g = newGame({ rng: scripted(...Array(7).fill(HOLD)) });
    g.setStake(10);
    let res;
    for (let i = 0; i < 7; i++) res = g.jump();
    expect(res).toEqual({ to: 7, breaks: false, status: "won", n: 7, payout: 17086 });
    expect(g.snapshot().balance).toBe(100000 - 1000 + 17086);
    expect(g.snapshot().canJump).toBe(false);
    expect(g.snapshot().canCashOut).toBe(false);
  });

  test("Rejouer remet en état prêt et ramène la mise au solde", () => {
    const g = newGame({ rng: scripted(BREAK), balance: 50000 });
    g.setStake(400);
    g.jump(); // perd 400 $, reste 100 $
    g.newRound();
    const s = g.snapshot();
    expect(s.status).toBe("ready");
    expect(s.n).toBe(0);
    expect(s.stake).toBe(100);
    expect(s.canJump).toBe(true);
  });

  test("un RNG qui échoue ne débite rien", () => {
    const g = newGame({ rng: () => { throw new Error("panne"); } });
    expect(() => g.jump()).toThrow("panne");
    expect(g.snapshot().balance).toBe(100000);
    expect(g.snapshot().status).toBe("ready");
  });
});

describe("bornes de la mise", () => {
  test("1 ≤ mise ≤ solde, dollars entiers", () => {
    const g = newGame({ balance: 105050 }); // 1 050,50 $
    expect(g.checkStake(1)).toBeNull();
    expect(g.checkStake(1050)).toBeNull();
    expect(g.checkStake(1051)).toBe("max");
    expect(g.checkStake(0)).toBe("min");
    expect(g.checkStake(-5)).toBe("min");
    expect(g.checkStake(1.5)).toBe("format");
    expect(g.checkStake(NaN)).toBe("format");
    expect(g.checkStake("10")).toBe("format");
    expect(() => g.setStake(0)).toThrow();
    expect(() => g.setStake(1051)).toThrow();
    g.setStake(1050);
    expect(g.snapshot().stake).toBe(1050);
  });

  test("tapis : miser tout le solde puis perdre → 0 $ et recharge", () => {
    const g = newGame({ rng: scripted(BREAK) });
    g.setStake(1000);
    expect(g.snapshot().canRefill).toBe(false);
    g.jump();
    expect(g.snapshot().balance).toBe(0);
    expect(g.snapshot().canRefill).toBe(true);
    g.newRound();
    expect(g.snapshot().canJump).toBe(false);
    g.refill();
    const s = g.snapshot();
    expect(s.balance).toBe(100000);
    expect(s.canRefill).toBe(false);
    expect(s.canJump).toBe(true);
  });

  test("recharge aussi sous 1 $ (mise minimale impossible), jamais au-dessus", () => {
    expect(newGame({ balance: 50 }).snapshot().canRefill).toBe(true);
    expect(newGame({ balance: 100 }).snapshot().canRefill).toBe(false);
    expect(() => newGame({ balance: 100 }).refill()).toThrow();
  });

  test("pas de recharge en pleine partie", () => {
    const g = newGame({ rng: scripted(HOLD), balance: 100 });
    g.setStake(1);
    g.jump(); // solde 0, pot en jeu
    expect(g.snapshot().canRefill).toBe(false);
    expect(() => g.refill()).toThrow();
  });
});

// ---------- Persistance ----------

describe("persistance", () => {
  test("le solde est relu et sauvegardé sous banquise.balance", () => {
    const store = memoryStorage({ "banquise.balance": "4200" });
    const g = G.create({ storage: store, rng: scripted(BREAK) });
    expect(g.snapshot().balance).toBe(4200);
    g.setStake(10);
    g.jump();
    expect(store.map.get(G.STORAGE_KEY)).toBe("3200");
  });

  test("valeur corrompue → 1 000 $", () => {
    for (const bad of ["abc", "-5", "12.5", "", "1e5", "99999999999999999999"]) {
      const store = memoryStorage({ "banquise.balance": bad });
      expect(G.create({ storage: store }).snapshot().balance).toBe(100000);
      expect(store.map.get(G.STORAGE_KEY)).toBe("100000");
    }
  });

  test("stockage qui lève ou absent : pas de plantage", () => {
    const broken = {
      getItem() { throw new Error("SecurityError"); },
      setItem() { throw new Error("QuotaExceededError"); },
    };
    const g = G.create({ storage: broken, rng: scripted(HOLD) });
    expect(g.snapshot().balance).toBe(100000);
    expect(() => g.jump()).not.toThrow();
    // sans option storage : localStorage est absent sous bun
    expect(globalThis.localStorage).toBeUndefined();
    expect(G.create().snapshot().balance).toBe(100000);
  });
});

// ---------- Hasard ----------

describe("tirage", () => {
  test("rejet des valeurs ≥ plus grand multiple de 3 (pas de biais de modulo)", () => {
    // 2^32 - 1 est le seul tirage rejeté pour n = 3
    expect(G.randomBelow(3, scripted(0xffffffff, 0xfffffffe))).toBe(0xfffffffe % 3);
    expect(G.randomBelow(3, scripted(0xfffffffe))).toBe(2);
    // n = 10 : limite = 2^32 - 6
    expect(G.randomBelow(10, scripted(2 ** 32 - 6, 2 ** 32 - 7))).toBe((2 ** 32 - 7) % 10);
  });

  test("RNG invalide ou bloqué : erreur explicite", () => {
    expect(() => G.randomBelow(3, () => 0.5)).toThrow();
    expect(() => G.randomBelow(3, () => -1)).toThrow();
    expect(() => G.randomBelow(3, () => 2 ** 32)).toThrow();
    expect(() => G.randomBelow(3, () => 0xffffffff)).toThrow("rejet");
  });

  test("la cassure vaut 0 sur {0,1,2}", () => {
    expect(G.drawBreak(scripted(0))).toBe(true);
    expect(G.drawBreak(scripted(1))).toBe(false);
    expect(G.drawBreak(scripted(2))).toBe(false);
    expect(G.drawBreak(scripted(3))).toBe(true);
  });

  test("fréquence de cassure ≈ 1/3 avec crypto.getRandomValues", () => {
    const N = 300_000;
    let breaks = 0;
    for (let i = 0; i < N; i++) if (G.drawBreak()) breaks++;
    // écart-type de la proportion : sqrt(2/9/N) ≈ 0,00086 → tolérance ≈ 7σ
    expect(Math.abs(breaks / N - 1 / 3)).toBeLessThan(0.006);
  });
});

// ---------- Équité ----------

describe("Monte-Carlo : espérance = mise pour toute stratégie", () => {
  const N = 200_000;
  const STAKE = 100; // dollars

  for (let k = 1; k <= 7; k++) {
    test(`encaisser après ${k} saut(s)`, () => {
      const start = 1e12;
      const g = G.create({ storage: null, balance: start, rng: seeded(0xbadc0de + k) });
      g.setStake(STAKE);
      for (let i = 0; i < N; i++) {
        let res;
        do res = g.jump();
        while (res.status === "playing" && res.n < k);
        if (res.status === "playing") g.cashOut();
        g.newRound();
      }
      // gain moyen / mise = (solde final - solde initial + total misé) / total misé
      const staked = N * STAKE * 100;
      const ratio = (g.snapshot().balance - start + staked) / staked;
      // variance théorique du gain/mise : 1,5^k - 1 → tolérance à 4σ
      const tol = 4 * Math.sqrt((1.5 ** k - 1) / N);
      expect(Math.abs(ratio - 1)).toBeLessThan(tol);
    });
  }

  test("espérance exacte : (2/3)ⁿ × 1,5ⁿ = 1", () => {
    for (let n = 0; n <= 7; n++) expect(((2 / 3) ** n) * G.multiplier(n)).toBeCloseTo(1, 12);
  });
});
