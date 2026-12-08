// Moteur et boîte automatique, paramétrés par le profil de la voiture (profiles.ts).
// Logique pure, sans three.js : testée dans tests/car.
import type { Powertrain } from './profiles';

const RPM_PER_RADS = 60 / (2 * Math.PI);
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export const GEARBOX = Object.freeze({
	/** Durée d'un passage : couple réduit, régime qui glisse vers le nouveau rapport. */
	shiftTime: 0.3,
	/** Couple transmis pendant un passage. */
	shiftTorque: 0.35,
	/** Frein maintenu à l'arrêt pendant ce temps : marche arrière. */
	reverseHold: 0.35,
	/** Vitesse de recul maximale, m/s. */
	reverseTop: 8.5,
});

/** Démultiplication totale (boîte × pont) d'un rapport : -1 = R, 0 = N. */
export function overallRatio(p: Powertrain, gear: number): number {
	if (gear === -1) return p.reverse * p.final;
	if (gear < 1) return 0;
	return p.ratios[Math.min(gear, p.ratios.length) - 1] * p.final;
}

/** Régime imposé par les roues sur ce rapport, à la vitesse |speed| (m/s). */
export function wheelRpm(p: Powertrain, speed: number, gear: number): number {
	return (Math.abs(speed) / p.wheelRadius) * overallRatio(p, gear) * RPM_PER_RADS;
}

/** Vitesse (m/s) atteinte à `rpm` sur ce rapport. */
export function speedAtRpm(p: Powertrain, rpm: number, gear: number): number {
	const r = overallRatio(p, gear);
	return r > 0 ? ((rpm / RPM_PER_RADS) * p.wheelRadius) / r : 0;
}

/** Couple à pleine charge (N·m) à ce régime, multiplicateur de réglage compris. */
export function torqueAt(p: Powertrain, rpm: number): number {
	const xs = p.torqueRpm;
	const ys = p.torqueNm;
	const k = p.torqueScale ?? 1;
	if (rpm <= xs[0]) return ys[0] * k;
	const n = xs.length;
	if (rpm >= xs[n - 1]) return ys[n - 1] * k;
	let i = 1;
	while (xs[i] < rpm) i++;
	const t = (rpm - xs[i - 1]) / (xs[i] - xs[i - 1]);
	return (ys[i - 1] + (ys[i] - ys[i - 1]) * t) * k;
}

/** Frein moteur pied levé (N·m, positif = retient). */
export function engineBrakeAt(p: Powertrain, rpm: number): number {
	return p.engineBrake * (0.25 + 0.75 * clamp((rpm - p.idle) / (p.redline - p.idle), 0, 1));
}

/** Plus petit écart entre deux rapports consécutifs (rapport du suivant au précédent). */
function minStep(p: Powertrain): number {
	let m = 1;
	for (let i = 1; i < p.ratios.length; i++) m = Math.min(m, p.ratios[i] / p.ratios[i - 1]);
	return m;
}

/** Seuil de montée de rapport selon la charge : tôt pied léger, près du rupteur à fond. */
export function upshiftRpm(p: Powertrain, load: number): number {
	const low = p.idle + 0.32 * (p.redline - p.idle);
	return low + (p.redline - 300 - low) * Math.pow(clamp(load, 0, 1), 1.15);
}

/**
 * Seuil de rétrogradage : toujours sous le régime d'arrivée d'une montée (pas de pompage),
 * quel que soit l'écart entre rapports.
 */
export function downshiftRpm(p: Powertrain, load: number): number {
	const l = clamp(load, 0, 1);
	return upshiftRpm(p, l) * minStep(p) * (0.6 + 0.32 * Math.pow(l, 1.4));
}

/** Au freinage, on rétrograde sous ce régime (frein moteur, régime qui remonte). */
export function brakeDownshiftRpm(p: Powertrain): number {
	return 0.32 * p.redline;
}

/**
 * Rapport souhaité, un cran à la fois. `speed` = |vitesse| (m/s), `load` = charge pour les montées,
 * `demand` = charge établie pour les descentes.
 */
export function desiredGear(p: Powertrain, gear: number, speed: number, load: number, demand = load): number {
	const top = p.ratios.length;
	const g = clamp(gear, 1, top);
	const rpm = wheelRpm(p, speed, g);
	// Le convertisseur glisse un peu : on compare le régime moteur probable, pas celui des roues.
	if (g < top && rpm * (1 + 0.02 * load) > upshiftRpm(p, load)) return g + 1;
	if (g > 1 && rpm < downshiftRpm(p, demand) && wheelRpm(p, speed, g - 1) < upshiftRpm(p, load) * 0.97) return g - 1;
	return g;
}

/**
 * Boîte auto : rapport, passages temporisés, marche arrière au frein maintenu.
 * `update` reçoit les pédales du joueur ; en marche arrière c'est le frein qui fait reculer, et
 * l'accélérateur qui freine.
 */
export class Transmission {
	gear = 1;
	/** > 0 pendant un passage (s restantes). */
	shiftTimer = 0;
	/**
	 * Charge pour les montées : moyenne de l'accélérateur, qui monte vite et redescend lentement
	 * (pas de montée au moindre lever de pied ; des à-coups au clavier comptent pour leur moyenne).
	 */
	load = 0;
	/** Accélérateur « établi » : monte lentement, retombe aussitôt (pas de kickdown sur un tapotement). */
	demand = 0;
	private cooldown = 0;
	private hold = 0;
	/** Croisière : vitesse à peu près stable depuis un moment, on passe les rapports tôt. */
	private accel = 0;
	private lastSpeed = 0;
	private cruise = 0;

	constructor(public p: Powertrain) {}

	reset() {
		this.gear = 1;
		this.shiftTimer = 0;
		this.load = 0;
		this.demand = 0;
		this.cooldown = 0;
		this.hold = 0;
		this.accel = 0;
		this.lastSpeed = 0;
		this.cruise = 0;
	}

	/** Change de boîte à chaud : le rapport est ramené dans les bornes, sans à-coup. */
	setPowertrain(p: Powertrain) {
		this.p = p;
		if (this.gear > p.ratios.length) this.gear = p.ratios.length;
	}

	get shifting() {
		return this.shiftTimer > 0;
	}

	/** `speed` signée le long de l'avant (m/s). */
	update(dt: number, speed: number, throttleIn: number, brakeIn: number) {
		const p = this.p;
		this.shiftTimer = Math.max(0, this.shiftTimer - dt);
		this.cooldown = Math.max(0, this.cooldown - dt);
		const stopped = Math.abs(speed) < 0.4;

		if (this.gear === -1) {
			// R → D dès qu'on accélère presque à l'arrêt.
			if (throttleIn > 0.1 && speed > -0.6) this.engage(1);
			this.load = brakeIn;
			return;
		}
		// D → R : frein maintenu à l'arrêt, sans accélérateur.
		if (stopped && brakeIn > 0.3 && throttleIn < 0.05) {
			this.hold += dt;
			if (this.hold >= GEARBOX.reverseHold) {
				this.hold = 0;
				this.engage(-1);
				return;
			}
		} else this.hold = 0;

		this.load += (throttleIn - this.load) * (1 - Math.exp(-(throttleIn > this.load ? 2.5 : 0.8) * dt));
		this.demand = throttleIn < this.demand ? throttleIn : this.demand + (throttleIn - this.demand) * (1 - Math.exp(-3 * dt));
		if (dt > 0) this.accel += ((speed - this.lastSpeed) / dt - this.accel) * (1 - Math.exp(-2 * dt));
		this.lastSpeed = speed;
		// Un appui franc et tenu met fin à la croisière (kickdown possible).
		this.cruise = Math.abs(this.accel) < 0.7 && speed > 4 && this.demand < 0.6 ? this.cruise + dt : 0;
		const upLoad = this.cruise > 1.2 ? Math.min(this.load, 0.35) : this.load;

		// Presque arrêté : retour direct en 1re.
		if (this.gear > 1 && speed < 2.5) {
			this.engage(1);
			return;
		}
		if (this.cooldown > 0 || speed < 0) return;
		const prev = this.gear;
		let next: number;
		if (brakeIn > 0.05) {
			// Au freinage : jamais de montée, et on rétrograde tôt.
			next = prev > 1 && wheelRpm(p, speed, prev) < brakeDownshiftRpm(p) && wheelRpm(p, speed, prev - 1) < 0.85 * p.redline ? prev - 1 : prev;
		} else next = desiredGear(p, prev, speed, upLoad, this.demand);
		if (next !== prev) {
			const quick = next < prev && (this.demand > 0.8 || brakeIn > 0.2);
			this.engage(next);
			// Après une montée, on attend avant de redescendre (et inversement), sauf kickdown ou freinage.
			this.cooldown = quick ? 0.3 : next > prev ? 0.6 : 0.9;
		}
	}

	private engage(gear: number) {
		if (gear === this.gear) return;
		const fromReverse = this.gear === -1 || gear === -1;
		this.gear = gear;
		this.shiftTimer = fromReverse ? 0.2 : GEARBOX.shiftTime;
		this.cooldown = 0.6;
	}
}

/**
 * Régime moteur : convertisseur de couple (le moteur peut tourner plus vite que les roues, jusqu'au
 * calage) puis lissage par l'inertie du moteur. Gère aussi le limiteur.
 */
export class Engine {
	rpm: number;
	/** Injection coupée par le limiteur. */
	cut = false;

	constructor(public p: Powertrain) {
		this.rpm = p.idle;
	}

	reset() {
		this.rpm = this.p.idle;
		this.cut = false;
	}

	setPowertrain(p: Powertrain) {
		this.p = p;
		this.cut = false;
	}

	/** `wheel` = régime imposé par les roues sur le rapport engagé (patinage compris), `throttle` 0..1. */
	update(dt: number, wheel: number, throttle: number, shifting: boolean): number {
		const p = this.p;
		const slip = p.idle + Math.pow(throttle, 0.75) * (p.stall - p.idle);
		const coupled = wheel * (1 + 0.02 * throttle);
		let target = Math.max(coupled, slip);
		if (target > p.redline + 150) target = p.redline + 150;
		const rate = shifting ? 11 : target > this.rpm ? 9 : 6;
		this.rpm += (target - this.rpm) * (1 - Math.exp(-rate * dt));
		if (this.rpm >= p.redline) this.cut = true;
		else if (this.rpm < p.redline - 250) this.cut = false;
		return this.rpm;
	}

	/**
	 * Couple moteur en sortie de convertisseur (N·m, ≥ 0), avant démultiplication. `wheel` sert à la
	 * multiplication du convertisseur. Le frein moteur est à part (`engineBrakeAt`).
	 */
	torque(throttle: number, wheel: number): number {
		if (this.cut || throttle <= 0) return 0;
		// Multiplication du convertisseur : jusqu'à ×1,7 au calage, ×1 une fois accroché.
		const ratio = clamp(wheel / Math.max(this.rpm, 1), 0, 1);
		const mult = 1 + 0.7 * (1 - ratio) * (1 - ratio);
		return torqueAt(this.p, this.rpm) * throttle * mult;
	}
}
