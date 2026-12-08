// Correspondance état de la voiture → niveaux et paramètres du mixage. Logique pure, testée.
import type { CarSpecs, Surface } from '../core/types';

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
export const smoothstep = (a: number, b: number, x: number) => {
	const t = clamp((x - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};

/* ── Caractère du moteur ─────────────────────────────────────────────────────── */

/** Caractère sonore, déduit de l'architecture (`specs`), pas du nom de la voiture. */
export type EngineKind = 'i4' | 'i6' | 'flat6';

export function engineKind(specs: Readonly<Pick<CarSpecs, 'cylinders' | 'layout'>>): EngineKind {
	if (specs.layout === 'flat') return 'flat6';
	return (specs.cylinders ?? 4) >= 6 ? 'i6' : 'i4';
}

/** Dosages d'un caractère (curseurs `?tune`, 1 = réglage d'origine). Modifiés en place. */
export interface EngineSound {
	/** Niveau du moteur. */
	level: number;
	/** Brillance : ouverture du filtre de caisse et râpe. */
	bright: number;
	/** Grave : passe-bas étroit de l'échappement, surtout au ralenti. */
	bass: number;
	/** 6 en ligne : résonances métalliques qui montent dans les tours. */
	metal: number;
	/** Flat-6 : inégalité des bancs (borborygme). */
	burble: number;
	/** Turbo : sifflement et souffle du compresseur. */
	whistle: number;
	/** Turbo : décharge quand on lâche l'accélérateur sous pression. */
	pssh: number;
	/** Turbo : décharge aux passages de rapport (part de `pssh`, 0 = jamais). */
	psshShift: number;
}

export const ENGINE_SOUNDS: Readonly<Record<EngineKind, EngineSound>> = {
	i4: { level: 1, bright: 1, bass: 1, metal: 0, burble: 0, whistle: 1, pssh: 1, psshShift: 0.4 },
	i6: { level: 0.95, bright: 1, bass: 1, metal: 1, burble: 0, whistle: 1, pssh: 1, psshShift: 0.4 },
	flat6: { level: 0.9, bright: 1, bass: 1, metal: 0, burble: 1, whistle: 1, pssh: 1, psshShift: 0.4 },
};

/* ── Turbo ───────────────────────────────────────────────────────────────────── */

/** Modèle de pression : constantes réglables, modifiées en place. */
export const TURBO = {
	/** Part de la plage de régime où le turbo commence à charger, et où il donne tout. */
	spoolStart: 0.22,
	spoolFull: 0.62,
	/** Temps de réponse à la montée, s (au bas de la plage ; deux fois plus vif en haut). */
	lagUp: 0.85,
	/** Retombée naturelle (pied qui se relève doucement), s. */
	lagDown: 0.45,
	/** Vidange par la soupape de décharge, s. */
	dumpTau: 0.06,
	/** Pression minimale pour qu'un lâcher fasse « pssh ». */
	dumpMin: 0.28,
};

export interface TurboState {
	/** Pression 0..1. */
	boost: number;
	/** Pied engagé sous pression : un lâcher déclenchera la décharge. */
	armed: boolean;
	/** Temps restant de vidange, s. */
	venting: number;
	/** Compteur de décharges (chaque incrément = un « pssh ») et amplitude de la dernière. */
	seq: number;
	amt: number;
}

export function newTurboState(): TurboState {
	return { boost: 0, armed: false, venting: 0, seq: 0, amt: 0 };
}

/**
 * Un pas du turbo. Pression cible = charge × régime (rien sous `spoolStart`), atteinte avec un temps
 * de réponse ; un lâcher d'accélérateur sous pression (ou un passage de rapport, `shiftDump` > 0)
 * ouvre la décharge : la pression chute vite et `seq` s'incrémente.
 */
export function stepTurbo(
	t: TurboState,
	dt: number,
	rpm: number,
	throttle: number,
	specs: Readonly<CarSpecs>,
	shiftStart = false,
	shiftDump = 0,
	k = TURBO,
): TurboState {
	if (!specs.turbo) {
		t.boost = Math.max(0, t.boost - dt * 4);
		t.armed = false;
		t.venting = 0;
		return t;
	}
	const n = clamp((rpm - specs.idleRpm) / Math.max(1, specs.redlineRpm - specs.idleRpm), 0, 1);
	const thr = clamp(throttle, 0, 1);
	let amt = -1;
	if (t.armed && thr < 0.2) amt = t.boost;
	else if (shiftStart && shiftDump > 0 && t.boost > k.dumpMin) amt = t.boost * shiftDump;
	if (amt >= 0) {
		t.seq = (t.seq + 1) % 1000;
		t.amt = clamp(amt, 0, 1);
		t.venting = 0.25;
		t.armed = false;
	}
	if (!t.armed && t.venting <= 0 && thr > 0.45 && t.boost > k.dumpMin) t.armed = true;
	if (t.armed && t.boost <= k.dumpMin * 0.7) t.armed = false;

	const target = t.venting > 0 ? 0 : thr * smoothstep(k.spoolStart, k.spoolFull, n);
	let tau: number;
	if (t.venting > 0) tau = k.dumpTau;
	else if (target > t.boost) tau = k.lagUp * (1 - 0.5 * n);
	else tau = k.lagDown;
	t.boost += (target - t.boost) * (1 - Math.exp(-dt / Math.max(1e-3, tau)));
	t.venting = Math.max(0, t.venting - dt);
	return t;
}

/* ── Cibles du moteur ────────────────────────────────────────────────────────── */

/** Cibles du DSP (voir EngineParams dans engine-dsp.ts) et gain de sortie. */
export interface EngineTargets {
	/** Toujours 1 : l'hôte a posé des cibles (voir EngineParams). */
	ready: number;
	rpm: number;
	load: number;
	vtec: number;
	limiter: number;
	/** Gain de sortie du moteur (monte un peu avec le régime). */
	gain: number;
	/** Plage de régime de la voiture courante : le timbre se répartit dessus. */
	idleRpm: number;
	redlineRpm: number;
	cylinders: number;
	flat: number;
	turbo: number;
	boost: number;
	dumpSeq: number;
	dumpAmt: number;
	level: number;
	bright: number;
	bass: number;
	metal: number;
	burble: number;
	whistle: number;
	pssh: number;
}

export function newEngineTargets(): EngineTargets {
	return {
		ready: 1,
		rpm: 800,
		load: 0,
		vtec: 0,
		limiter: 0,
		gain: 0,
		idleRpm: 800,
		redlineRpm: 8000,
		cylinders: 4,
		flat: 0,
		turbo: 0,
		boost: 0,
		dumpSeq: 0,
		dumpAmt: 0,
		level: 1,
		bright: 1,
		bass: 1,
		metal: 0,
		burble: 0,
		whistle: 1,
		pssh: 1,
	};
}

/**
 * `shiftDip` 0..1 : creux de charge pendant un passage de rapport (1 = au plus fort).
 * `turbo` : état du turbo (pression, décharges), sans effet sur un moteur atmosphérique.
 * Remplit et rend `out`.
 */
export function engineTargets(
	rpm: number,
	throttle: number,
	specs: Readonly<CarSpecs>,
	shiftDip: number,
	out: EngineTargets,
	turbo?: Readonly<TurboState>,
	sounds: Readonly<Record<EngineKind, EngineSound>> = ENGINE_SOUNDS,
): EngineTargets {
	const r = Math.max(0, rpm);
	const n = clamp((r - specs.idleRpm) / Math.max(1, specs.redlineRpm - specs.idleRpm), 0, 1);
	// Au ralenti le moteur tire un peu (il faut le garder en vie) : jamais tout à fait à vide.
	const idleLoad = 0.16 * (1 - smoothstep(0, 0.25, n));
	let load = Math.max(clamp(throttle, 0, 1), idleLoad) * (1 - 0.75 * clamp(shiftDip, 0, 1));
	const boosted = !!specs.turbo;
	// Turbo : hors pression le moteur pousse moins fort (et sonne plus sourd).
	if (boosted) load *= 0.72 + 0.28 * (turbo?.boost ?? 0);
	out.rpm = r;
	out.load = load;
	// Came haute : au-dessus du seuil, d'autant plus franche que la charge est forte. Pas de VTEC, pas de bascule.
	const vt = specs.vtecRpm;
	out.vtec = vt !== null && r >= vt ? 0.3 + 0.7 * smoothstep(0.1, 0.6, load) : 0;
	out.limiter = r >= specs.redlineRpm - 60 && throttle > 0.3 ? 1 : 0;
	out.gain = 0.72 + 0.38 * n;
	out.idleRpm = specs.idleRpm;
	out.redlineRpm = specs.redlineRpm;
	out.cylinders = specs.cylinders ?? 4;
	out.flat = specs.layout === 'flat' ? 1 : 0;
	out.turbo = boosted ? 1 : 0;
	out.boost = boosted ? (turbo?.boost ?? 0) : 0;
	out.dumpSeq = turbo?.seq ?? 0;
	out.dumpAmt = turbo?.amt ?? 0;
	const snd = sounds[engineKind(specs)];
	out.level = snd.level;
	out.bright = snd.bright;
	out.bass = snd.bass;
	out.metal = snd.metal;
	out.burble = snd.burble;
	out.whistle = snd.whistle;
	out.pssh = snd.pssh;
	return out;
}

/** Crissement : glisse franche, à une vitesse suffisante, roues au sol. */
export function squealLevel(slip: number, speed: number, airborne: boolean, surface: Surface): number {
	if (airborne) return 0;
	const s = smoothstep(0.12, 0.7, slip) * smoothstep(0.5, 6, Math.abs(speed));
	return s * (surface === 'asphalt' ? 1 : surface === 'gravel' ? 0.2 : 0.08);
}

/** Roulement des pneus (grondement), selon la vitesse et le revêtement. */
export function rollLevel(speed: number, airborne: boolean, surface: Surface): number {
	if (airborne) return 0;
	const v = Math.pow(clamp(Math.abs(speed) / 28, 0, 1), 0.75);
	return v * (surface === 'asphalt' ? 1 : surface === 'gravel' ? 0.75 : 0.55);
}

/* ── Gravier ─────────────────────────────────────────────────────────────────── */

/** Dosages du gravier (curseurs `?tune`), modifiés en place. */
export const GRAVEL = {
	/** Niveau général (1 = d'origine, nettement sous le moteur). */
	level: 1,
	/** Brillance : coupure du passe-bas des cailloux et du roulement. */
	bright: 1,
	/** Densité des impacts (rafales de gravillons projetés). */
	density: 1,
	/** Cailloux contre la carrosserie : impacts métalliques rares. */
	metal: 1,
	/** Fondu d'entrée et de sortie quand les roues touchent ou quittent le gravier, s. */
	fadeIn: 0.18,
	fadeOut: 0.3,
};

/** Gravier sous les roues : part des roues au sol dessus (0..1) et leur glisse moyenne (0..1). */
export interface GravelContact {
	coverage: number;
	slip: number;
}

export function newGravelContact(): GravelContact {
	return { coverage: 0, slip: 0 };
}

/** Remplit `out` depuis les roues (repli sur `fallback`, le revêtement sous l'avant, sans roues). */
export function gravelContact(
	wheels: readonly { surface: Surface; grounded: boolean; slip: number }[] | undefined,
	fallback: Surface,
	slip: number,
	airborne: boolean,
	out: GravelContact,
): GravelContact {
	out.coverage = 0;
	out.slip = 0;
	if (airborne) return out;
	if (!wheels || !wheels.length) {
		if (fallback === 'gravel') {
			out.coverage = 1;
			out.slip = clamp(slip, 0, 1);
		}
		return out;
	}
	let k = 0;
	let s = 0;
	for (let i = 0; i < wheels.length; i++)
		if (wheels[i].grounded && wheels[i].surface === 'gravel') {
			k++;
			s += clamp(wheels[i].slip, 0, 1);
		}
	out.coverage = k / wheels.length;
	out.slip = k ? s / k : 0;
	return out;
}

/** Lissage avec temps d'attaque et de relâche distincts (constantes de temps, s). */
export function stepFade(current: number, target: number, dt: number, attack: number, release: number): number {
	const tau = Math.max(1e-3, target > current ? attack : release);
	return current + (target - current) * (1 - Math.exp(-dt / tau));
}

export interface GravelMix {
	/** Chuintement du gravier qui roule sous la gomme (bruit rose, bas-médium). */
	roll: number;
	/** Pluie de gravillons projetés : couche 1, et couche 2 qui s'ajoute avec la vitesse et la glisse. */
	spray: number;
	spray2: number;
	/** Cailloux contre la carrosserie (rares, métalliques). */
	metal: number;
	/** Vitesse de lecture de la pluie (densité), bornée pour ne pas faire monter le timbre. */
	rate: number;
	/** Centre du chuintement et coupure du passe-bas de la pluie, Hz. */
	rollF: number;
	sprayLp: number;
}

export function newGravelMix(): GravelMix {
	return { roll: 0, spray: 0, spray2: 0, metal: 0, rate: 1, rollF: 450, sprayLp: 3500 };
}

/**
 * Gravier selon la vitesse (m/s), la part de roues dessus (déjà lissée) et leur glisse. La densité
 * des impacts monte avec la vitesse et la glisse ; rien à l'arrêt. Remplit `out`.
 */
export function gravelMix(speed: number, coverage: number, slip: number, out: GravelMix, t = GRAVEL): GravelMix {
	const v = Math.abs(speed);
	const lvl = Math.max(0, t.level) * clamp(coverage, 0, 1);
	const go = smoothstep(0.3, 5, v);
	const fast = smoothstep(4, 25, v);
	const sl = smoothstep(0.15, 0.8, slip) * go;
	const dens = Math.max(0, t.density);
	const bright = clamp(t.bright, 0.2, 3);
	const busy = clamp(0.35 * fast + 0.65 * sl, 0, 1);
	out.roll = 0.13 * lvl * go * (0.45 + 0.55 * fast);
	out.spray = 0.2 * lvl * go * Math.min(1, 0.4 + 0.6 * dens) * (0.5 + 0.5 * Math.max(fast, sl));
	out.spray2 = 0.14 * lvl * busy * clamp(dens, 0, 2);
	out.metal = 0.09 * lvl * Math.max(0, t.metal) * go * (0.4 + 0.6 * busy);
	out.rate = 0.85 + 0.25 * fast + 0.15 * sl;
	out.rollF = (320 + 260 * fast) * bright;
	out.sprayLp = (2600 + 1800 * fast) * bright;
	return out;
}
/** Frottement de l'herbe. */
export function grassLevel(speed: number, airborne: boolean, surface: Surface): number {
	if (airborne || surface !== 'grass') return 0;
	return smoothstep(0.3, 12, Math.abs(speed));
}

/** Vent : en carré de la vitesse, plafonné. */
export function windLevel(speed: number): number {
	const v = clamp(Math.abs(speed) / 42, 0, 1.3);
	return v * v;
}

/** Choc : rien sous 0,6 m/s, plein à 14 m/s. */
export function thudLevel(impact: number): number {
	return smoothstep(0.6, 14, impact);
}
