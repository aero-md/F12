// Moteur B16 et boîte automatique 4 rapports. Logique pure, sans three.js : testée dans tests/car.
import type { CarSpecs } from '../core/types';

const RPM_PER_RADS = 60 / (2 * Math.PI);
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export const ENGINE = Object.freeze({
	idle: 800,
	vtec: 5600,
	redline: 8200,
	/** Le limiteur recoupe l'injection sous ce régime. */
	limiterReset: 7950,
	/** Régime de calage du convertisseur à pleine charge. */
	stall: 2700,
});

export const GEARBOX = Object.freeze({
	/** Rapports avant, du 1er au 4e. */
	ratios: [3.19, 1.885, 1.296, 0.987] as readonly number[],
	reverse: 2.8,
	final: 4.4,
	efficiency: 0.88,
	/** Rayon de roulement d'un 195/55 R15, m. */
	wheelRadius: 0.296,
	/** Durée d'un passage : couple réduit, régime qui glisse vers le nouveau rapport. */
	shiftTime: 0.32,
	/** Couple transmis pendant un passage. */
	shiftTorque: 0.35,
	/** Frein maintenu à l'arrêt pendant ce temps : marche arrière. */
	reverseHold: 0.35,
	/** Vitesse de recul maximale, m/s. */
	reverseTop: 8.5,
});

export const SPECS: Readonly<CarSpecs> = Object.freeze({
	idleRpm: ENGINE.idle,
	redlineRpm: ENGINE.redline,
	vtecRpm: ENGINE.vtec,
	gearCount: GEARBOX.ratios.length,
	topSpeed: 54.4,
});

/** Démultiplication totale (boîte × pont) d'un rapport : -1 = R, 0 = N. */
export function overallRatio(gear: number): number {
	if (gear === -1) return GEARBOX.reverse * GEARBOX.final;
	if (gear < 1) return 0;
	return GEARBOX.ratios[Math.min(gear, GEARBOX.ratios.length) - 1] * GEARBOX.final;
}

/** Régime imposé par les roues sur ce rapport, à la vitesse |speed| (m/s). */
export function wheelRpm(speed: number, gear: number): number {
	return (Math.abs(speed) / GEARBOX.wheelRadius) * overallRatio(gear) * RPM_PER_RADS;
}

/** Vitesse (m/s) atteinte à `rpm` sur ce rapport. */
export function speedAtRpm(rpm: number, gear: number): number {
	const r = overallRatio(gear);
	return r > 0 ? ((rpm / RPM_PER_RADS) * GEARBOX.wheelRadius) / r : 0;
}

// Courbe de couple à pleine charge (N·m) : came douce jusqu'à 5 600, puis la came VTEC.
const TORQUE_RPM = [0, 800, 1500, 2500, 3500, 4500, 5300, 5600, 6200, 7000, 7600, 8200, 8800];
const TORQUE_NM = [70, 92, 108, 122, 132, 138, 134, 146, 151, 155, 150, 136, 100];

export function torqueAt(rpm: number): number {
	if (rpm <= TORQUE_RPM[0]) return TORQUE_NM[0];
	const n = TORQUE_RPM.length;
	if (rpm >= TORQUE_RPM[n - 1]) return TORQUE_NM[n - 1];
	let i = 1;
	while (TORQUE_RPM[i] < rpm) i++;
	const t = (rpm - TORQUE_RPM[i - 1]) / (TORQUE_RPM[i] - TORQUE_RPM[i - 1]);
	return TORQUE_NM[i - 1] + (TORQUE_NM[i] - TORQUE_NM[i - 1]) * t;
}

/** Frein moteur pied levé (N·m, positif = retient). */
export function engineBrakeAt(rpm: number): number {
	return 8 + 22 * clamp((rpm - ENGINE.idle) / (ENGINE.redline - ENGINE.idle), 0, 1);
}

/** Au freinage, on rétrograde sous ce régime. */
export const BRAKE_DOWNSHIFT = 2500;

/** Seuil de montée de rapport selon la charge (accélérateur « mémorisé »). */
export function upshiftRpm(load: number): number {
	return 2700 + 5050 * Math.pow(clamp(load, 0, 1), 1.15);
}

/** Seuil de rétrogradage selon la charge : sous ce régime, on descend. */
export function downshiftRpm(load: number): number {
	return 1500 + 2900 * Math.pow(clamp(load, 0, 1), 1.4);
}

/**
 * Rapport souhaité, un cran à la fois. `speed` = |vitesse| (m/s), `load` = charge mémorisée 0..1
 * (seuil de montée), `demand` ≤ `load` = charge établie (seuil de descente).
 * Les seuils sont choisis pour qu'un passage ne déclenche jamais le passage inverse.
 */
export function desiredGear(gear: number, speed: number, load: number, demand = load): number {
	const top = GEARBOX.ratios.length;
	const g = clamp(gear, 1, top);
	const rpm = wheelRpm(speed, g);
	// Le convertisseur glisse un peu : on compare le régime moteur probable, pas celui des roues.
	if (g < top && rpm * (1 + 0.02 * load) > upshiftRpm(load)) return g + 1;
	if (g > 1 && rpm < downshiftRpm(demand) && wheelRpm(speed, g - 1) < upshiftRpm(load) * 0.97) return g - 1;
	return g;
}

/**
 * Boîte auto : rapport, passages temporisés, marche arrière au frein maintenu.
 * `update` reçoit les pédales du joueur ; en marche arrière c'est le frein qui fait avancer
 * (reculer), et l'accélérateur qui freine.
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

	get shifting() {
		return this.shiftTimer > 0;
	}

	/** `speed` signée le long de l'avant (m/s). */
	update(dt: number, speed: number, throttleIn: number, brakeIn: number) {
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
			// Au freinage : jamais de montée, et on rétrograde tôt (frein moteur, régime qui remonte).
			next = prev > 1 && wheelRpm(speed, prev) < BRAKE_DOWNSHIFT && wheelRpm(speed, prev - 1) < 6500 ? prev - 1 : prev;
		} else next = desiredGear(prev, speed, upLoad, this.demand);
		if (next !== prev) {
			const quick = next < prev && (this.demand > 0.8 || brakeIn > 0.2);
			this.engage(next);
			// Après une montée, on attend avant de redescendre (et inversement), sauf kickdown ou freinage.
			this.cooldown = quick ? 0.3 : next > prev ? 0.7 : 0.9;
		}
	}

	private engage(gear: number) {
		if (gear === this.gear) return;
		const fromReverse = this.gear === -1 || gear === -1;
		this.gear = gear;
		this.shiftTimer = fromReverse ? 0.2 : GEARBOX.shiftTime;
		this.cooldown = 0.7;
	}
}

/**
 * Régime moteur : convertisseur de couple (le moteur peut tourner plus vite que les roues,
 * jusqu'au calage) puis lissage par l'inertie du moteur. Gère aussi le limiteur.
 */
export class Engine {
	rpm: number = ENGINE.idle;
	/** Injection coupée par le limiteur. */
	cut = false;

	reset() {
		this.rpm = ENGINE.idle;
		this.cut = false;
	}

	/**
	 * `wheel` = régime imposé par les roues sur le rapport engagé (patinage compris), `throttle` 0..1.
	 * Rend le régime.
	 */
	update(dt: number, wheel: number, throttle: number, shifting: boolean): number {
		const slip = ENGINE.idle + Math.pow(throttle, 0.75) * (ENGINE.stall - ENGINE.idle);
		const coupled = wheel * (1 + 0.02 * throttle);
		let target = Math.max(coupled, slip);
		if (target > ENGINE.redline + 150) target = ENGINE.redline + 150;
		const rate = shifting ? 11 : target > this.rpm ? 9 : 6;
		this.rpm += (target - this.rpm) * (1 - Math.exp(-rate * dt));
		if (this.rpm >= ENGINE.redline) this.cut = true;
		else if (this.rpm < ENGINE.limiterReset) this.cut = false;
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
		return torqueAt(this.rpm) * throttle * mult;
	}
}
