// Mise en forme des commandes : volant au clavier, pédales numériques, axes de manette, barre
// tactile. Logique pure, sans DOM, testée dans tests/cockpit.

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;

export interface SteerTuning {
	/** Vitesse de rampe vers la butée, unités de braquage par seconde, à l'arrêt et à haute vitesse. */
	rampLow: number;
	rampHigh: number;
	/** Retour au centre, mêmes unités. */
	centerLow: number;
	centerHigh: number;
	/** Contre-braquage (touche opposée au braquage en cours) : multiplicateur du retour au centre. */
	counter: number;
	/** Vitesse (m/s) à partir de laquelle on applique les valeurs « High ». */
	speedRef: number;
}

/**
 * Seul étage de lissage du volant au clavier : la voiture applique `CarInput.steer` tel quel. Rampe
 * linéaire qui part dès la première frame et atteint la butée en ~0,15 s à l'arrêt, ~0,25 s vite
 * (la douceur à haute vitesse vient surtout de la voiture, qui donne moins de lacet par unité).
 */
export const KEYBOARD_STEER: Readonly<SteerTuning> = Object.freeze({
	rampLow: 6.5,
	rampHigh: 4,
	centerLow: 8,
	centerHigh: 5,
	counter: 1.5,
	speedRef: 32,
});

/** 0 à l'arrêt, 1 à `speedRef` et au-delà, avec une entrée douce. */
export function speedBlend(speed: number, ref: number): number {
	const t = clamp(Math.abs(speed) / ref, 0, 1);
	return t * t * (3 - 2 * t);
}

/**
 * Un pas du volant au clavier. `target` vaut -1, 0 ou 1 (ou une valeur intermédiaire : croix de la
 * manette). Rampe linéaire, plus lente à haute vitesse ; retour au centre ; contre-braquage rapide.
 */
export function stepKeyboardSteer(
	current: number,
	target: number,
	dt: number,
	speed: number,
	t: Readonly<SteerTuning> = KEYBOARD_STEER,
): number {
	const k = speedBlend(speed, t.speedRef);
	const ramp = lerp(t.rampLow, t.rampHigh, k);
	const center = lerp(t.centerLow, t.centerHigh, k);
	let rate: number;
	if (target === 0) rate = center;
	else if (current * target < 0) rate = Math.max(ramp, center * t.counter);
	else if (Math.abs(target) < Math.abs(current)) rate = center;
	else rate = ramp;
	const step = rate * dt;
	const next = current + clamp(target - current, -step, step);
	return Math.abs(next) < 1e-4 && target === 0 ? 0 : next;
}

/** Pédale numérique (clavier, tactile) : montée et relâché rapides mais pas instantanés. */
export function stepPedal(current: number, pressed: boolean, dt: number, rise = 6, fall = 9): number {
	return pressed ? Math.min(1, current + rise * dt) : Math.max(0, current - fall * dt);
}

/** Axe de stick : zone morte, remise à l'échelle et courbe douce autour du centre. */
export function shapeAxis(x: number, dead = 0.12, expo = 1.45): number {
	const a = Math.abs(x);
	if (!(a > dead)) return 0;
	const u = clamp((a - dead) / (1 - dead), 0, 1);
	return Math.sign(x) * Math.pow(u, expo);
}

/** Gâchette 0..1 : petite zone morte et remise à l'échelle. */
export function shapeTrigger(v: number, dead = 0.04): number {
	if (!(v > dead)) return 0;
	return clamp((v - dead) / (1 - dead), 0, 1);
}

/**
 * Barre de braquage tactile : position absolue du doigt dans la barre → -1..1, avec une petite zone
 * morte au centre pour pouvoir rouler droit.
 */
export function padToSteer(x: number, left: number, width: number, dead = 0.06): number {
	if (!(width > 0)) return 0;
	const u = clamp(((x - left) / width) * 2 - 1, -1, 1);
	const a = Math.abs(u);
	if (a <= dead) return 0;
	return Math.sign(u) * Math.pow((a - dead) / (1 - dead), 1.15);
}

/** Lissage exponentiel indépendant du framerate. */
export function approach(current: number, target: number, rate: number, dt: number): number {
	return current + (target - current) * (1 - Math.exp(-rate * dt));
}

/** Comme `approach`, mais se pose exactement sur la cible une fois à moins de `snap`. */
export function approachSnap(current: number, target: number, rate: number, dt: number, snap: number): number {
	if (!Number.isFinite(current)) return target;
	const next = approach(current, target, rate, dt);
	return Math.abs(target - next) < snap ? target : next;
}
