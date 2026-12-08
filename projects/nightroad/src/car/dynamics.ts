// Physique arcade des voitures, sans bibliothèque, paramétrée par profil (profiles.ts) :
// - plan : le lacet suit le braquage (appliqué tel quel : l'Input le lisse, courbe progressive sans
//   coude, réponse critique sans dépassement), avec une accroche latérale généreuse (la vitesse pivote
//   vers le cap) : on s'inscrit dans une épingle sans lutter. Par-dessus, une couche de glisse : l'adhérence
//   arrière varie avec le freinage en entrée de virage, les gaz et la transmission (FF remise droite
//   par les gaz, FR/RR entretenues par les gaz, RR plus pendulaire), aide anti-tête-à-queue ;
// - longitudinal : moteur et boîte auto, traction selon les roues motrices et le transfert de charge,
//   ABS (jamais de blocage, ≈ 1 g sur l'asphalte) ;
// - vertical : quatre ressorts amortis sous les roues (pilonnement, tangage, roulis), posés sur
//   `world.groundAt`, avec décollages et réceptions ;
// - murs : `world.project` donne les obstacles durs, gabarit propre à la voiture ; rebond doux vers la
//   route, cap réaligné sur le mur, frottement faible, jamais d'arrêt net ni de toupie (`WALL`).
// Zéro allocation par frame : tout l'état est en champs numériques.
import { Vector3 } from 'three';
import type { CarInput, Ground, RoadProjection, Surface, World } from '../core/types';
import { newGround, newRoadFrame, newRoadProjection } from '../core/util';
import { Engine, GEARBOX, Transmission, engineBrakeAt, overallRatio, wheelRpm } from './drivetrain';
import { CIVIC, type CarProfile } from './profiles';

const G = 9.81;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

// Les objets de réglage ci-dessous (SUSPENSION, STEERING, WALL, et le profil de chaque voiture) ne
// sont pas gelés : le panneau `?tune` (tuning.ts) les modifie en place, ils sont relus à chaque pas.

/** Suspension. Seuls les gains de tangage et de roulis se règlent en roulant (le reste est lu au chargement). */
export const SUSPENSION = {
	/** Compression statique, m. */
	sag: 0.08,
	damping: 0.55,
	/** Course au-delà du statique avant la butée. */
	bump: 0.06,
	bumpStiffness: 8,
	/** Enfoncement maximal au-delà du statique : on ne traverse jamais le sol. */
	hard: 0.15,
	/** Gains visuels du tangage (freinage, accélération) et du roulis (virage). */
	pitchGain: 0.8,
	rollGain: 0.2,
	/** Accélération latérale (×g) au-delà de laquelle le roulis n'augmente plus. */
	rollMaxG: 1.7,
};

export const STEERING = {
	/** Braquage maximal des roues à l'arrêt, rad. */
	lock: 0.6,
	/** Angle visuel des roues : accélération latérale (×g) de référence et braquage minimal gardé. */
	target: 2.4,
	floor: 0.05,
	/**
	 * Lacet à pleine butée, en accélération latérale (×g × adhérence) : `turnLow` jusqu'à `turnFrom`,
	 * `turnHigh` au-delà de `turnTo` (m/s). Le lacet visé est proportionnel au braquage sur toute
	 * la course (pas de coude où il sature d'un coup).
	 */
	turnLow: 1.5,
	turnHigh: 1.38,
	turnFrom: 12,
	turnTo: 26,
	/**
	 * Au-delà de `turnTo`, l'autorité remonte jusqu'à `turnFast` à `turnFastAt` (m/s) : on enroule un
	 * virage de 80 m à 150 km/h au lieu de tirer tout droit.
	 */
	turnFast: 2.2,
	turnFastAt: 44,
	/**
	 * Courbe du volant : lacet ∝ s·(1 + p·(1 − |s|)). Pente 1 + p au centre, 1 − p en butée : progressive,
	 * sans coude ni seuil (l'ancien modèle saturait d'un coup vers la mi-course).
	 */
	progressive: 0.6,
	/** Même courbe à haute vitesse (même fondu que `turnFast`) : < 0 = doux au centre, la butée porte loin. */
	progressiveFast: -0.2,
	/** Réponse du lacet au volant : pulsation (rad/s), amortissement critique (pas de dépassement). */
	yawW: 26,
	/** Accroche latérale (×g × adhérence) : la vitesse qui pivote vers le cap. Au-dessus de `turn*`. */
	latGrip: 1.6,
	/** L'accroche latérale reste au moins à l'autorité du volant plus cette marge : la vitesse suit le cap. */
	latMargin: 0.2,
	/** Part de la vitesse latérale reprise par l'accroche qui est rendue vers l'avant (le reste frotte). */
	slideKeep: 0.85,
	/**
	 * Glisse intelligente : braquage au-delà de `smartSteer` (|s|) et vitesse au-delà de `smartFrom`
	 * (pleine à `smartTo`, m/s) → l'arrière décroche (force par voiture, `drift.smart`).
	 */
	smartSteer: 0.85,
	smartFrom: 26,
	smartTo: 36,
};

/** Fondu 0..1 de la haute vitesse (au-delà de `turnTo`). */
function fastBlend(speed: number): number {
	const t = clamp((Math.abs(speed) - STEERING.turnTo) / Math.max(STEERING.turnFastAt - STEERING.turnTo, 0.1), 0, 1);
	return t * t * (3 - 2 * t);
}

/** Accélération latérale (×g × adhérence) que donne la pleine butée à la vitesse |u|. */
export function turnAuthority(speed: number): number {
	const a = STEERING.turnFrom;
	const b = Math.max(STEERING.turnTo, a + 0.1);
	const t = clamp((Math.abs(speed) - a) / (b - a), 0, 1);
	const mid = STEERING.turnLow + (STEERING.turnHigh - STEERING.turnLow) * t * t * (3 - 2 * t);
	return mid + (STEERING.turnFast - STEERING.turnHigh) * fastBlend(speed);
}

/** Part du lacet maximal donnée par le braquage s (-1..1) : monotone, sans coude. */
export function steerCurve(s: number): number {
	const a = Math.abs(s);
	return s * (1 + STEERING.progressive * (1 - a));
}

/** Courbe du volant à la vitesse |u| : progressive en ville, douce au centre à haute vitesse. */
export function steerCurveAt(s: number, speed: number): number {
	const p = STEERING.progressive + (STEERING.progressiveFast - STEERING.progressive) * fastBlend(speed);
	return s * (1 + p * (1 - Math.abs(s)));
}

/** Lacet (rad/s) à pleine butée à la vitesse |u| : cinématique à basse vitesse, accroche au-delà. */
export function maxYawRate(speed: number, grip: number, wheelbase = CIVIC.chassis.wheelbase): number {
	const u = Math.abs(speed);
	return Math.min((u * Math.tan(STEERING.lock)) / wheelbase, (turnAuthority(u) * grip * G) / Math.max(u, 0.5));
}

/** Rebond doux sur les glissières, parois et lisières (`hitWall`). */
export const WALL = {
	/** Part de la vitesse vers le mur rendue vers la route, et bornes de ce rebond (m/s). */
	restitution: 0.35,
	bounceMin: 0.6,
	bounceMax: 2.5,
	/** Frottement de l'impact le long du mur (× vitesse d'impact) et frottement continu (m/s²). */
	friction: 0.15,
	scrape: 1,
	/** Choc de face : part de la vitesse d'impact déviée le long du mur (pas d'arrêt net). */
	deflect: 0.4,
	/** Cap après le choc : angle de sortie vers la route (rad), celui du rebond, borné. */
	exitMin: 0.015,
	exitMax: 0.07,
	/** Réalignement : rotation totale maximale (rad, garde-fou ; la cible est le parallèle), vitesse (1/s) et plafond (rad/s). */
	alignMax: 1.7,
	alignRate: 8,
	alignSpeed: 2.5,
};

/** Adhérence relative selon le revêtement. */
export const GRIP: Readonly<Record<Surface, number>> = Object.freeze({ asphalt: 1, gravel: 0.66, grass: 0.5 });
const ROLLING_OFF: Readonly<Record<Surface, number>> = Object.freeze({ asphalt: 0, gravel: 0.035, grass: 0.065 });

/** Rattrapage assisté : vitesse minimale (m/s). Le reste de la glisse est par voiture (profile.drift). */
const ASSIST_MIN_SPEED = 3;

/** Rattrapage dans le sens de la route (réglable). */
export const ASSIST = {
	/** Regard en avant sur la route : distance fixe (m) plus vitesse × `lookTime` (s). */
	look: 5,
	lookTime: 0.35,
	/** Au-delà de cet écart de cap avec la route (rad, ~100°), demi-tour volontaire : on n'impose rien. */
	giveUp: 1.75,
	/** L'assistance reste un moment après la glisse (décroissance, 1/s), le temps de remettre dans l'axe. */
	memory: 0.8,
	/** Retour de la trajectoire vers l'axe de la route : gain relatif à `drift.assist` (personnalité). */
	road: 1,
	/** Part de l'accroche latérale utilisable pour faire tourner la trajectoire (la vitesse suit le nez). */
	pairShare: 0.6,
	/** Rémanence de la sortie de glisse (1/s). */
	hold: 3,
};
/** Civic : les gaz remettent droite (accroche et reprise renforcées). */
const FF_PULL = 2.5;
/** Civic : force du redressement par les gaz (rad/s par rad de dérive). */
const FF_STRAIGHTEN = 3;
/** Civic : lever le pied en virage fait encore pivoter. */
const LIFT_OFF = 0.18;

const BRAKE_DECEL = 10;
const HANDBRAKE_DECEL = 3.2;
const MAX_STEP = 1 / 120;
/** Un mur à moins de cette distance du bord de chaussée (m) porte le bas-côté. */
const SUPPORT_REACH = 2.2;
/** Demi-largeur et demi-longueur de l'empreinte du pneu sondée sous chaque roue, m. */
const FOOT_W = 0.09;
const FOOT_L = 0.12;
const RHO = 1.225;
const SAG = SUSPENSION.sag;
const BUMP = SAG + SUSPENSION.bump;
const HARD = SAG + SUSPENSION.hard;

// Roues de la low-poly (Civic) : 0 AVG, 1 AVD, 2 ARG, 3 ARD (x droite, z arrière).
export const WHEEL_X = [-CIVIC.chassis.halfTrack, CIVIC.chassis.halfTrack, -CIVIC.chassis.halfTrack, CIVIC.chassis.halfTrack] as const;
export const WHEEL_Z = [-CIVIC.chassis.wheelbase / 2, -CIVIC.chassis.wheelbase / 2, CIVIC.chassis.wheelbase / 2, CIVIC.chassis.wheelbase / 2] as const;

/** Braquage maximal (rad) à la vitesse |u| : baisse peu avec la vitesse. */
export function steerLimit(speed: number, wheelbase = CIVIC.chassis.wheelbase): number {
	const u2 = Math.max(speed * speed, 1);
	return clamp(Math.atan((wheelbase * STEERING.target * G) / u2) + STEERING.floor, 0, STEERING.lock);
}

export class CarPhysics {
	/** Origine : au sol, milieu de l'empattement. */
	px = 0;
	py = 0;
	pz = 0;
	/** Cap (rotation autour de Y, three.js) ; tangage + = nez en l'air ; roulis + = côté droit en l'air. */
	yaw = 0;
	pitch = 0;
	roll = 0;
	vx = 0;
	vy = 0;
	vz = 0;
	/** Vitesse de lacet vers la droite, rad/s (= -dyaw/dt) : part du volant + part de la glisse. */
	turn = 0;
	turnSteer = 0;
	turnSteerRate = 0;
	turnSlide = 0;
	turnRate = 0;
	/** Rotation de cap restant à appliquer après un choc contre un mur (rad, sens de `yaw`). */
	wallTurn = 0;
	pitchRate = 0;
	rollRate = 0;
	/** Braquage normalisé filtré, -1..1. */
	steer = 0;
	steerAngle = 0;
	/** Vitesse le long de l'avant, et dérive latérale (m/s). */
	speed = 0;
	lateral = 0;
	/** Accélérations lissées (longitudinale, latérale), m/s². */
	accel = 0;
	latAccel = 0;
	/** Adhérence arrière relative (1 = accroche, moins = l'arrière glisse). */
	rearGrip = 1;
	/** Pédales appliquées (en marche arrière, le frein accélère). */
	throttle = 0;
	brake = 0;
	handbrake = false;
	slip = 0;
	/** Patinage des roues motrices 0..1. */
	spin = 0;
	airborne = false;
	impact = 0;
	surface: Surface = 'asphalt';
	readonly compression: number[] = [SAG, SAG, SAG, SAG];
	readonly contact: boolean[] = [true, true, true, true];
	readonly ground: number[] = [0, 0, 0, 0];
	/** Par roue (0 AVG, 1 AVD, 2 ARG, 3 ARD) : glisse du pneu lissée 0..1 et revêtement sous la roue. */
	readonly wheelSlip: number[] = [0, 0, 0, 0];
	readonly wheelSurface: Surface[] = ['asphalt', 'asphalt', 'asphalt', 'asphalt'];
	private readonly stepWheel = new Float64Array(4);
	readonly trans: Transmission;
	readonly engine: Engine;
	readonly road: RoadProjection = newRoadProjection();
	hasRoad = false;

	/** Profil courant et grandeurs dérivées. */
	profile: CarProfile = CIVIC;
	private readonly wx = new Float64Array(4);
	private readonly wz = new Float64Array(4);
	private readonly cx = new Float64Array(4);
	private readonly cz = new Float64Array(4);
	private k = 0;
	private d = 0;
	private kb = 0;
	private pitchI = 0;
	private rollI = 0;

	private readonly g: Ground = newGround();
	private readonly probe = new Vector3();
	private fresh = true;
	private airTime = 0;
	/** Durée du freinage en braquant en cours (le décrochage au freinage est transitoire). */
	private trailTime = 0;
	/** Mémoire de glisse (1 → 0) : le rattrapage continue un peu après la fin de la dérive. */
	private slideMem = 0;
	/** Poids de sortie de glisse, avec rémanence. */
	private exitHold = 0;
	/** Sens de la route un peu devant, horizontal unitaire, dans le sens de marche (`roadOk` si connu). */
	private roadOk = false;
	private roadDX = 0;
	private roadDZ = -1;
	/** Sens de marche sur la route (+1 vers s croissant, -1 sinon, 0 inconnu). */
	private roadSign = 0;
	private readonly ahead = newRoadFrame();
	private stepSlip = 0;
	/** Repère de chaussée de la dernière projection (voir `supportFloor`). */
	private readonly sup = new Float64Array(10);
	private supL = false;
	private supR = false;

	constructor(profile: CarProfile = CIVIC) {
		this.trans = new Transmission(profile.power);
		this.engine = new Engine(profile.power);
		this.setProfile(profile);
	}

	/** Change de voiture à chaud : position, vitesse et cap gardés, rapport ramené dans les bornes. */
	setProfile(p: CarProfile) {
		this.profile = p;
		const c = p.chassis;
		const ht = c.halfTrack;
		const hl = c.wheelbase / 2;
		this.wx.set([-ht, ht, -ht, ht]);
		this.wz.set([-hl, -hl, hl, hl]);
		this.cx.set([-c.halfWidth, c.halfWidth, -c.halfWidth, c.halfWidth]);
		this.cz.set([-c.front, -c.front, c.rear, c.rear]);
		this.k = (c.mass * G) / (4 * SAG);
		this.d = SUSPENSION.damping * 2 * Math.sqrt((this.k * c.mass) / 4);
		this.kb = this.k * SUSPENSION.bumpStiffness;
		const len = c.front + c.rear;
		this.pitchI = (c.mass * (len * len + 1.3 * 1.3)) / 12;
		this.rollI = (c.mass * (4 * c.halfWidth * c.halfWidth + 1.3 * 1.3)) / 12;
		this.trans.setPowertrain(p.power);
		this.engine.setPowertrain(p.power);
	}

	/** Position d'une roue du profil courant (repère voiture). */
	wheelX(i: number) {
		return this.wx[i];
	}
	wheelZ(i: number) {
		return this.wz[i];
	}

	reset(position: Vector3, heading: Vector3) {
		this.px = position.x;
		this.py = position.y;
		this.pz = position.z;
		this.yaw = Math.atan2(-heading.x, -heading.z);
		this.pitch = Math.asin(clamp(heading.y, -0.5, 0.5));
		this.roll = 0;
		this.vx = this.vy = this.vz = 0;
		this.turn = this.turnRate = this.turnSteer = this.turnSteerRate = this.turnSlide = this.pitchRate = this.rollRate = 0;
		this.wallTurn = 0;
		this.steer = this.steerAngle = 0;
		this.speed = this.lateral = this.accel = this.latAccel = 0;
		this.rearGrip = 1;
		this.trailTime = 0;
		this.slideMem = 0;
		this.exitHold = 0;
		this.roadOk = false;
		this.roadSign = 0;
		this.throttle = this.brake = 0;
		this.slip = this.spin = this.impact = 0;
		this.wheelSlip.fill(0);
		this.stepWheel.fill(0);
		this.airborne = false;
		this.airTime = 0;
		this.trans.reset();
		this.engine.reset();
		this.hasRoad = false;
		this.fresh = true;
		for (let i = 0; i < 4; i++) {
			this.compression[i] = SAG;
			this.contact[i] = true;
			this.ground[i] = this.py;
		}
	}

	update(dt: number, input: Readonly<CarInput>, world: World) {
		this.impact = 0;
		if (this.fresh) this.settle(world);
		if (!(dt > 0)) return;

		const thrIn = clamp(input.throttle || 0, 0, 1);
		const brkIn = clamp(input.brake || 0, 0, 1);
		this.trans.update(dt, this.speed, thrIn, brkIn);
		const rev = this.trans.gear === -1;
		this.throttle = rev ? brkIn : thrIn;
		this.brake = rev ? thrIn : brkIn;
		this.handbrake = !!input.handbrake;
		// Braquage appliqué tel quel : l'Input le lisse déjà (rampe clavier), la voiture n'ajoute pas de retard.
		this.steer = clamp(input.steer || 0, -1, 1);

		const n = Math.min(8, Math.ceil(dt / MAX_STEP - 1e-6));
		const h = dt / n;
		let slip = 0;
		this.stepWheel.fill(0);
		this.aimRoad(world);
		for (let i = 0; i < n; i++) {
			this.step(h, world);
			if (this.stepSlip > slip) slip = this.stepSlip;
		}
		this.collide(world, dt);

		const grounded = this.contact[0] || this.contact[1] || this.contact[2] || this.contact[3];
		this.airTime = grounded ? 0 : this.airTime + dt;
		this.airborne = this.airTime > 0.08;
		this.slip += (slip - this.slip) * (1 - Math.exp(-(slip > this.slip ? 14 : 6) * dt));
		for (let i = 0; i < 4; i++) {
			const s = this.stepWheel[i];
			const w = this.wheelSlip[i];
			// Une roue en l'air ne glisse sur rien : retombée franche.
			this.wheelSlip[i] = this.contact[i] ? w + (s - w) * (1 - Math.exp(-(s > w ? 14 : 6) * dt)) : 0;
		}
		if (!Number.isFinite(this.px + this.py + this.pz + this.vx + this.vy + this.vz + this.yaw + this.turn)) this.recover();
	}

	/**
	 * Sens de la route un peu devant (selon la vitesse), dans le sens où roule la voiture : la cible du
	 * rattrapage. Une fois par frame, sur la dernière projection.
	 */
	private aimRoad(world: World) {
		this.roadOk = false;
		if (!this.hasRoad) return;
		const t = this.road.frame.tangent;
		const sp = Math.hypot(this.vx, this.vz);
		// Sens de marche avec hystérésis : il ne bascule que quand la vitesse part franchement dans
		// l'autre sens (sinon, voiture en travers, la cible se retournerait d'une frame à l'autre).
		const along = sp > 0.5 ? (t.x * this.vx + t.z * this.vz) / sp : 0;
		if (this.roadSign === 0) this.roadSign = along >= 0 ? 1 : -1;
		else if (along > 0.5) this.roadSign = 1;
		else if (along < -0.5) this.roadSign = -1;
		const dir = this.roadSign;
		world.sample(Math.max(0, this.road.s + dir * (ASSIST.look + sp * ASSIST.lookTime)), this.ahead);
		const a = this.ahead.tangent;
		const len = Math.hypot(a.x, a.z);
		if (!(len > 1e-6)) return;
		this.roadDX = (dir * a.x) / len;
		this.roadDZ = (dir * a.z) / len;
		this.roadOk = true;
	}

	/** Pose la caisse à plat sur le sol sous les quatre roues (après un reset). */
	private settle(world: World) {
		const sy = Math.sin(this.yaw);
		const cy = Math.cos(this.yaw);
		for (let i = 0; i < 4; i++) {
			const lx = this.wx[i];
			const lz = this.wz[i];
			world.groundAt(this.px + cy * lx + sy * lz, this.pz - sy * lx + cy * lz, this.g);
			this.ground[i] = Number.isFinite(this.g.height) ? this.g.height : Number.isFinite(this.py) ? this.py : 0;
			this.compression[i] = SAG;
			this.contact[i] = true;
			this.wheelSurface[i] = this.g.surface;
			if (i === 0) this.surface = this.g.surface;
		}
		const gr = this.ground;
		const c = this.profile.chassis;
		this.py = (gr[0] + gr[1] + gr[2] + gr[3]) / 4;
		this.pitch = Math.atan2((gr[0] + gr[1] - gr[2] - gr[3]) / 2, c.wheelbase);
		this.roll = Math.atan2((gr[1] + gr[3] - gr[0] - gr[2]) / 2, 2 * c.halfTrack);
		this.vy = this.pitchRate = this.rollRate = 0;
		this.fresh = false;
	}

	private recover() {
		this.probe.set(Number.isFinite(this.px) ? this.px : 0, 0, Number.isFinite(this.pz) ? this.pz : 0);
		this.vx = this.vy = this.vz = 0;
		this.turn = this.turnRate = this.turnSteer = this.turnSteerRate = this.turnSlide = this.pitchRate = this.rollRate = this.pitch = this.roll = 0;
		this.wallTurn = 0;
		this.rearGrip = 1;
		if (!Number.isFinite(this.yaw)) this.yaw = 0;
		this.px = this.probe.x;
		this.pz = this.probe.z;
		this.fresh = true;
	}

	private step(h: number, world: World) {
		const p = this.profile;
		const c = p.chassis;
		const pw = p.power;
		const hd = p.handling;
		const tune = p.drift;
		const M = c.mass;
		const L = c.wheelbase;
		const sy = Math.sin(this.yaw);
		const cy = Math.cos(this.yaw);
		const fx = -sy;
		const fz = -cy;
		const rx = cy;
		const rz = -sy;
		const sp = Math.sin(this.pitch);
		const cp = Math.cos(this.pitch);
		const sr = Math.sin(this.roll);
		const cr = Math.cos(this.roll);

		/* ── Suspension : un ressort amorti par roue ── */
		let sumF = 0;
		let tqP = 0;
		let tqR = 0;
		let nF = 0;
		let nR = 0;
		let muF = 0;
		let muR = 0;
		let crr = 0;
		let frontSurface: Surface | null = null;
		// Garde-fou : une roue ne « monte » jamais une marche de plus de 0,5 m d'un coup (paroi,
		// sol incohérent) ; un sol indéfini garde la hauteur précédente.
		const gCap = (this.ground[0] + this.ground[1] + this.ground[2] + this.ground[3]) / 4 + 0.5;
		for (let i = 0; i < 4; i++) {
			const lx = this.wx[i];
			const lz = this.wz[i];
			const wx = this.px + rx * lx - fx * lz;
			const wz = this.pz + rz * lx - fz * lz;
			let gh = this.footprint(world, wx, wz, rx, rz, fx, fz);
			if (!Number.isFinite(gh)) gh = this.ground[i];
			else {
				if (gh > gCap) gh = gCap;
				gh = this.supportFloor(wx, wz, gh);
			}
			const gv = clamp((gh - this.ground[i]) / h, -12, 12);
			this.ground[i] = gh;
			const surf = this.g.surface;
			this.wheelSurface[i] = surf;
			const mu = GRIP[surf];
			if (i < 2) {
				muF += mu * 0.5;
				if (frontSurface === null || mu < GRIP[frontSurface]) frontSurface = surf;
			} else muR += mu * 0.5;
			crr += (c.rolling + ROLLING_OFF[surf]) * 0.25;

			const yc = this.py - lz * sp + lx * sr;
			const vc = this.vy - lz * cp * this.pitchRate + lx * cr * this.rollRate;
			const comp = gh - yc + SAG;
			this.compression[i] = comp;
			if (comp > 0) {
				let f = this.k * comp + this.d * (gv - vc);
				if (comp > BUMP) f += this.kb * (comp - BUMP);
				if (f < 0) f = 0;
				this.contact[i] = true;
				if (i < 2) nF++;
				else nR++;
				sumF += f;
				tqP -= f * lz;
				tqR += f * lx;
			} else this.contact[i] = false;
		}
		if (frontSurface !== null && nF > 0) this.surface = frontSurface;
		const fc = nF / 2;
		const rc = nR / 2;
		const ac = (nF + nR) / 4;
		const gr = this.ground;
		muF *= hd.grip * hd.front;
		muR *= hd.grip * hd.rear;

		/* ── Longitudinal : moteur, traction, freins ABS, résistances ── */
		let u = this.vx * fx + this.vz * fz;
		let v = this.vx * rx + this.vz * rz;
		const u0 = u;
		const gear = this.trans.gear;
		const dir = gear === -1 ? -1 : 1;
		const ratio = overallRatio(pw, gear);
		const slopeF = (gr[0] + gr[1] - gr[2] - gr[3]) / 2 / L;
		const slopeR = (gr[1] + gr[3] - gr[0] - gr[2]) / 2 / (2 * c.halfTrack);

		let thr = this.throttle;
		if (gear === -1 && -u > GEARBOX.reverseTop) thr *= clamp(1 - (-u - GEARBOX.reverseTop), 0, 1);
		if (u > pw.governor) thr *= clamp(1 - (u - pw.governor) / 1.5, 0, 1);
		const driveFront = hd.drive === 'FF';
		const drivenContact = driveFront ? nF : nR;
		// Patinage, ou roues motrices en l'air : le moteur s'emballe un peu (ça s'entend).
		const wheel = wheelRpm(pw, u, gear) * (1 + 0.6 * this.spin + (drivenContact === 0 ? 0.3 * thr : 0));
		const rpm = this.engine.update(h, wheel, thr, this.trans.shifting);
		let torque = this.engine.torque(thr, wheel);
		if (this.trans.shifting) torque *= GEARBOX.shiftTorque;
		let drive = (torque * ratio * pw.efficiency) / pw.wheelRadius;
		// Traction : charge sur l'essieu moteur, avec le transfert de charge (l'accélération déleste l'avant).
		const transfer = (M * this.accel * c.cgHeight) / L;
		const load = driveFront ? M * G * c.frontWeight - transfer : M * G * (1 - c.frontWeight) + transfer;
		const traction = Math.max(0, (driveFront ? muF : muR * hd.rearGrip) * load * (driveFront ? fc : rc) * 0.95);
		let spin = 0;
		if (drive > traction) {
			spin = (drive - traction) / Math.max(traction, 800);
			drive = traction;
		}
		this.spin = spin > 1 ? 1 : spin;
		drive *= dir;

		// ABS : jamais de blocage, décélération plafonnée par l'adhérence (≈ 1 g sur l'asphalte).
		const muAvg = muF * 0.6 + muR * 0.4;
		const brakeDemand = this.brake * BRAKE_DECEL;
		const brakeF = M * Math.min(brakeDemand, muAvg * G) * ac;
		const hbF = this.handbrake ? M * HANDBRAKE_DECEL * muR * rc : 0;
		const rollF = crr * M * G * ac;
		const engineBrake = u * dir > 0.5 ? ((engineBrakeAt(pw, rpm) * (1 - thr) * ratio * pw.efficiency) / pw.wheelRadius) * (driveFront ? fc : rc) : 0;
		const hold = this.throttle < 0.02 && Math.abs(u) < 0.8 ? M * 3 * ac : 0;
		const drag = 0.5 * RHO * c.dragArea * u * Math.abs(u);
		const grav = ((-M * G * slopeF) / Math.sqrt(1 + slopeF * slopeF)) * ac;

		u += ((drive + grav - drag) / M) * h;
		const resist = ((brakeF + hbF + rollF + engineBrake + hold) / M) * h;
		if (Math.abs(u) <= resist) u = 0;
		else u -= Math.sign(u) * resist;
		const absCut = Math.abs(u) > 2 && brakeDemand > muAvg * G ? 0.25 : 0;

		/* ── Lacet : suit le braquage, accroche généreuse ── */
		const absU = Math.abs(u);
		const steerAbs = Math.abs(this.steer);
		this.steerAngle = this.steer * steerLimit(absU, L);
		const muC = muF * 0.55 + muR * 0.45;
		// Lacet visé : courbe du braquage (douce au centre à haute vitesse), bornée par l'accroche à pleine butée.
		const rSteer = steerCurveAt(this.steer, absU) * maxYawRate(absU, muC, L) * (u < 0 ? -1 : 1);
		const beta = u > 3 ? Math.atan2(v, u) : 0;
		// Après un choc contre un mur, la vitesse appartient au mur le temps que le cap se réaligne :
		// la dérive qu'il a créée n'est pas une glisse (ni survirage, ni aide, ni accroche qui ramène
		// la vitesse vers le mur).
		const wallW = clamp(Math.abs(this.wallTurn) / 0.1, 0, 1);
		const sliding = Math.abs(beta) * (1 - wallW);
		// Cap de la route un peu devant, dans le sens de marche (calculé par update) : écart signé du nez,
		// + = la route part à droite. Au-delà de `giveUp` (demi-tour volontaire), on n'impose rien.
		let roadErr = 0;
		let roadOk = false;
		if (this.roadOk) {
			const dx = this.roadDX;
			const dz = this.roadDZ;
			roadErr = Math.atan2(dx * rx + dz * rz, dx * fx + dz * fz);
			roadOk = Math.abs(roadErr) < ASSIST.giveUp;
		}
		// Sortie de glisse : volant relâché ou contre-braqué, même un peu, pendant la glisse et un court
		// moment après (`slideMem`). `against` = part du braquage qui s'oppose au retour dans l'axe ; au-delà
		// de 0,35, le joueur garde la main (drift voulu, demi-tour).
		this.slideMem = sliding > 0.08 ? 1 : this.slideMem * Math.exp(-ASSIST.memory * h);
		const against = roadOk ? -this.steer * Math.sign(roadErr) : -this.steer * (beta >= 0 ? 1 : -1);
		const active = sliding > 0.02 ? 1 : this.slideMem > 0.02 ? this.slideMem : 0;
		const exitNow = active > 0 && u > ASSIST_MIN_SPEED ? active * clamp(1 - (against - 0.05) / 0.3, 0, 1) : 0;
		// Rémanence : quand la dérive repasse par zéro, un contre-braquage encore tenu devient « vers
		// l'intérieur » de l'autre côté ; la sortie ne s'éteint pas d'un coup (pas de coup de queue).
		this.exitHold = Math.max(exitNow, this.exitHold * Math.exp(-ASSIST.hold * h));
		const exitW = u > ASSIST_MIN_SPEED ? this.exitHold : 0;
		// `into` : le braquage entretient la glisse (vers l'intérieur, à l'opposé de la vitesse).
		const into = -this.steer * (beta >= 0 ? 1 : -1);

		// Adhérence arrière visée : freinage en entrée de virage, gaz selon la transmission, frein à main.
		let gTarget = 1;
		let recover = tune.recover * (1 + tune.exitRecover * exitW);
		let latBoost = 1;
		// Freinage en virage : l'effet est un coup (≈ 0,4 s plein, éteint à 1,4 s), pas un état.
		this.trailTime = this.brake > 0.1 && steerAbs > 0.3 ? this.trailTime + h : Math.max(0, this.trailTime - 2 * h);
		if (u > 6 && rc > 0) {
			const brakeTurn = this.brake * steerAbs * clamp(1.4 - this.trailTime, 0, 1);
			gTarget -= tune.trail * brakeTurn;
			if (hd.drive === 'FF') {
				if (thr > 0.1) {
					// Le train avant tire : l'arrière reprend vite, la vitesse s'aligne sur le cap.
					recover *= 1 + FF_PULL * thr;
					latBoost = 1 + 0.6 * thr * (1 - this.rearGrip);
				} else {
					// Pied levé : une glisse déjà amorcée s'entretient (progressif, sans seuil brutal), tant
					// que le volant la tient.
					gTarget -= 2 * LIFT_OFF * clamp((sliding - 0.03) / 0.05, 0, 1) * Math.max(steerAbs, 0.5) * (1 - exitW);
				}
			} else if (sliding > 0.08 && thr > 0.4) {
				// Survirage de puissance : les gaz (plus qu'à mi-course) entretiennent la glisse, moins
				// quand le volant ne la tient plus.
				gTarget -= tune.power * clamp((thr - 0.4) / 0.5, 0, 1) * clamp(sliding / 0.2, 0.4, 1) * (1 - 0.5 * exitW);
			}
		}
		// Glisse intelligente : volant près de la butée à bonne vitesse, l'avant ne peut pas donner plus ;
		// l'arrière décroche et la voiture pivote au lieu de tirer tout droit (bornée par l'aide à
		// `slideLimit`, éteinte dès que le volant s'ouvre).
		const smartW =
			clamp((steerAbs - STEERING.smartSteer) / Math.max(1 - STEERING.smartSteer, 0.01), 0, 1) *
			clamp((absU - STEERING.smartFrom) / Math.max(STEERING.smartTo - STEERING.smartFrom, 0.1), 0, 1) *
			(sliding > 0.06 && into < 0 ? 0 : 1);
		if (u > 0 && rc > 0) gTarget -= tune.smart * smartW;
		if (this.handbrake && absU > 3 && rc > 0) gTarget = Math.min(gTarget, 0.25);
		gTarget = clamp(gTarget, 0.15, 1);
		this.rearGrip += (gTarget - this.rearGrip) * (1 - Math.exp(-(gTarget < this.rearGrip ? tune.onset : recover) * h));
		const loose = 1 - this.rearGrip;

		// L'arrière qui glisse fait pivoter le nez vers l'intérieur : du côté où la dérive grandit une
		// fois en glisse (le contre-braquage s'y oppose), du côté du braquage à l'amorce.
		const side = sliding > 0.06 ? -Math.sign(beta) : steerAbs > 0.05 ? Math.sign(this.steer) * Math.sign(u) : Math.sign(this.turn);
		// Lacet en deux parts. Celle du volant est vive pour toutes les voitures ; celle de la glisse
		// a la dynamique de la transmission (pendule pour la Porsche).
		let rDrive = rSteer;
		// Civic : sous les gaz, le train avant tire et ramène le cap vers la trajectoire.
		if (hd.drive === 'FF' && thr > 0.1 && sliding > 0.03) rDrive += FF_STRAIGHTEN * thr * beta;
		// Aide : au-delà de la dérive maximale, on ramène le cap vers la trajectoire (jamais de tête-à-queue).
		const bMax = hd.slideLimit;
		if (beta > bMax || beta < -bMax) rDrive += 12 * (beta - clamp(beta, -bMax, bMax)) * (1 - wallW);
		// Rattrapage assisté : volant relâché ou contre-braqué, le nez revient dans le SENS DE LA ROUTE
		// (tangente un peu devant), d'autant plus vite qu'il en est loin ; la vitesse suit le cap par
		// l'accroche. Sans route connue, vers la trajectoire.
		// Deux parts : le nez se recale sur la vitesse (dérive → 0), et la paire nez + vitesse tourne
		// vers l'axe de la route, assez lentement pour que l'accroche fasse suivre la vitesse (pas de
		// contre-glisse).
		let assistYaw = tune.assist * clamp(beta, -tune.assistMax, tune.assistMax);
		if (roadOk) {
			const course = roadErr - beta;
			const follow = (muC * G * Math.max(STEERING.latGrip, turnAuthority(absU) + STEERING.latMargin)) / Math.max(absU, 3);
			const pairMax = ASSIST.pairShare * follow;
			// Avec le lacet que demande déjà le volant, la vitesse doit pouvoir suivre (≤ 90 % de l'accroche).
			const room = 0.9 * follow;
			const lo = Math.max(-pairMax, Math.min(0, -room - rSteer));
			const hi = Math.min(pairMax, Math.max(0, room - rSteer));
			assistYaw += clamp(tune.assist * ASSIST.road * course, lo, hi);
		}
		rDrive += exitW * assistYaw * (1 - wallW);
		// En sortie, la part de la glisse s'éteint, amortie au moins critiquement (pas d'effet ressort).
		const rSlide = side * tune.over * loose * clamp(absU / 15, 0, 1.2) * (1 - exitW);
		if (fc > 0) {
			const ws = STEERING.yawW * (0.5 + 0.5 * fc);
			this.turnSteerRate += (ws * ws * (rDrive - this.turnSteer) - 2 * ws * this.turnSteerRate) * h;
			this.turnSteer += this.turnSteerRate * h;
			const w = tune.yawW;
			const z = tune.yawZ + (Math.max(tune.yawZ, 1.1) - tune.yawZ) * exitW;
			this.turnRate += (w * w * (rSlide - this.turnSlide) - 2 * z * w * this.turnRate) * h;
			this.turnSlide += this.turnRate * h;
		} else {
			this.turnSteerRate *= 1 - 3 * h;
			this.turnRate *= 1 - 3 * h;
			this.turnSteer *= 1 - 0.4 * h;
			this.turnSlide *= 1 - 0.4 * h;
		}
		this.turn = clamp(this.turnSteer + this.turnSlide, -3, 3);
		const dYaw = -this.turn * h;
		this.yaw += dYaw;
		// Réalignement après un choc contre un mur : rapide, borné, sans à-coup. Une rotation du volant
		// dans le même sens compte pour le réalignement (pas de double rotation).
		if (this.wallTurn !== 0) {
			let lim = WALL.alignSpeed * h;
			if (dYaw * this.wallTurn > 0) {
				const used = Math.min(Math.abs(dYaw), Math.abs(this.wallTurn));
				this.wallTurn -= Math.sign(this.wallTurn) * used;
				lim = Math.max(0, lim - used);
			}
			const d = clamp(this.wallTurn * (1 - Math.exp(-WALL.alignRate * h)), -lim, lim);
			this.yaw += d;
			this.wallTurn = Math.abs(this.wallTurn - d) < 1e-4 ? 0 : this.wallTurn - d;
		}

		// La vitesse monde ne tourne pas avec la caisse : on la réexprime dans le nouveau repère.
		const wvx = fx * u + rx * v;
		const wvz = fz * u + rz * v;
		const sy2 = Math.sin(this.yaw);
		const cy2 = Math.cos(this.yaw);
		u = -wvx * sy2 - wvz * cy2;
		v = wvx * cy2 - wvz * sy2;
		// Dévers, puis accroche latérale : la vitesse pivote vers le cap (moins quand l'arrière glisse).
		v -= G * slopeR * 0.6 * ac * h;
		// La glisse oriente la caisse, pas la trajectoire : l'accroche latérale ne baisse pas (arcade).
		let latGrip = muC * G * Math.max(STEERING.latGrip, turnAuthority(absU) + STEERING.latMargin) * ac * latBoost * (1 - 0.85 * wallW);
		if (sliding > bMax) latGrip *= 1.6;
		const grip = latGrip * h;
		const vBefore = v;
		v = v > grip ? v - grip : v < -grip ? v + grip : 0;
		// L'accroche réoriente la vitesse plus qu'elle ne la freine : une glisse ne tue pas l'élan.
		const lost = vBefore * vBefore - v * v;
		if (lost > 0 && u > 1) u = Math.sqrt(u * u + STEERING.slideKeep * lost);
		this.vx = -sy2 * u + cy2 * v;
		this.vz = -cy2 * u - sy2 * v;

		const k = 1 - Math.exp(-8 * h);
		this.accel += ((u - u0) / h - this.accel) * k;
		// Accélération latérale réelle = effort des pneus (la réexpression dans le repère tournant n'en
		// est pas un) : u·r en virage établi, plafonnée par l'accroche en glisse.
		this.latAccel += ((v - vBefore) / h - this.latAccel) * k;
		this.speed = u;
		this.lateral = v;

		/* ── Vertical : pilonnement, tangage, roulis ── */
		this.vy += (sumF / M - G) * h;
		this.pitchRate += ((tqP + M * this.accel * c.cgHeight * SUSPENSION.pitchGain) / this.pitchI) * h;
		// Roulis visuel plafonné : au-delà de `rollMaxG`, la caisse ne penche plus davantage (arcade).
		const rollAcc = clamp(this.latAccel, -SUSPENSION.rollMaxG * G, SUSPENSION.rollMaxG * G);
		this.rollRate += ((tqR + M * rollAcc * c.cgHeight * SUSPENSION.rollGain) / this.rollI) * h;
		if (ac === 0) {
			// En l'air : la caisse se recale doucement sur le sol en dessous (réception à plat).
			const gp = Math.atan(slopeF);
			const gRoll = Math.atan(slopeR);
			this.pitchRate += ((gp - this.pitch) * 14 - this.pitchRate * 3) * h;
			this.rollRate += ((gRoll - this.roll) * 20 - this.rollRate * 5) * h;
		}
		this.py += this.vy * h;
		this.pitch += this.pitchRate * h;
		this.roll += this.rollRate * h;
		if (this.pitch > 0.5 || this.pitch < -0.5) {
			this.pitch = clamp(this.pitch, -0.5, 0.5);
			this.pitchRate = 0;
		}
		if (this.roll > 0.25 || this.roll < -0.25) {
			this.roll = clamp(this.roll, -0.25, 0.25);
			this.rollRate = 0;
		}
		// Butée dure : la caisse ne s'enfonce jamais dans le sol.
		const sp2 = Math.sin(this.pitch);
		const sr2 = Math.sin(this.roll);
		let lift = 0;
		for (let i = 0; i < 4; i++) {
			const comp = gr[i] - (this.py - this.wz[i] * sp2 + this.wx[i] * sr2) + SAG;
			if (comp - HARD > lift) lift = comp - HARD;
		}
		if (lift > 0) {
			this.py += lift;
			if (this.vy < 0) {
				if (-this.vy > 3) this.impact = Math.max(this.impact, -this.vy);
				this.vy *= -0.1;
			}
		}

		this.px += this.vx * h;
		this.pz += this.vz * h;

		// Crissement : glisse latérale, patinage, ABS en action, lacet au plafond d'accroche.
		const sideSlip = clamp((sliding - 0.04) / 0.22, 0, 1) * clamp((absU - 3) / 5, 0, 1);
		const atLimit = clamp((Math.abs(u * this.turn) / (muC * G) - 1) * 1.5, 0, 0.6) * clamp((absU - 6) / 8, 0, 1);
		this.stepSlip = Math.max(this.spin * 0.7, sideSlip, atLimit, absCut, this.handbrake && absU > 3 ? 0.5 : 0);

		// Glisse par pneu (traces, fumée) : l'arrière porte la dérive et le frein à main, les roues
		// motrices le patinage ; l'avant ne frotte que légèrement en drift ou à la limite (pas de
		// traces dans un virage normal, ni au freinage : l'ABS ne bloque jamais).
		const drift = clamp((sliding - 0.04) / 0.25, 0, 1) * clamp((absU - 3) / 5, 0, 1);
		const front = Math.max(0.35 * drift, 0.4 * atLimit, absCut, driveFront ? this.spin : 0);
		const rear = Math.max(drift, this.handbrake && absU > 3 ? 0.75 : 0, absCut, driveFront ? 0 : this.spin);
		for (let i = 0; i < 4; i++) {
			const raw = this.contact[i] ? (i < 2 ? front : rear) : 0;
			if (raw > this.stepWheel[i]) this.stepWheel[i] = raw;
		}
	}

	/** Point de contact au sol de la roue i (0 AVG, 1 AVD, 2 ARG, 3 ARD), monde, même en l'air. */
	wheelContact(i: number, out: Vector3): Vector3 {
		const sy = Math.sin(this.yaw);
		const cy = Math.cos(this.yaw);
		const lx = this.wx[i];
		const lz = this.wz[i];
		return out.set(this.px + cy * lx + sy * lz, this.ground[i], this.pz - sy * lx + cy * lz);
	}

	/** Murs durs de la route : on recale, on retire la vitesse vers le mur, on glisse. */
	private collide(world: World, dt: number) {
		this.probe.set(this.px, this.py, this.pz);
		world.project(this.probe, this.hasRoad ? this.road.s : undefined, this.road);
		this.hasRoad = true;
		const wl = this.road.wallLeft;
		const wr = this.road.wallRight;
		const hasL = Number.isFinite(wl);
		const hasR = Number.isFinite(wr);
		this.supL = this.supR = false;
		if (!hasL && !hasR) return;
		const f = this.road.frame;
		let nx = f.right.x;
		let nz = f.right.z;
		const len = Math.hypot(nx, nz);
		const tl = Math.hypot(f.tangent.x, f.tangent.z);
		if (len < 1e-6 || tl < 1e-6) return;
		nx /= len;
		nz /= len;
		// Repère de chaussée pour `supportFloor` (sous-pas de la frame suivante).
		const halfW = f.width / 2;
		this.sup[0] = f.position.x;
		this.sup[1] = f.position.y;
		this.sup[2] = f.position.z;
		this.sup[3] = f.tangent.x / tl;
		this.sup[4] = f.tangent.z / tl;
		this.sup[5] = f.tangent.y / tl;
		this.sup[6] = nx;
		this.sup[7] = nz;
		this.sup[8] = f.right.y / len;
		this.sup[9] = halfW;
		this.supL = hasL && wl > -(halfW + SUPPORT_REACH);
		this.supR = hasR && wr < halfW + SUPPORT_REACH;

		for (let pass = 0; pass < 2; pass++) {
			const sy = Math.sin(this.yaw);
			const cy = Math.cos(this.yaw);
			let minOff = Infinity;
			let maxOff = -Infinity;
			let minX = 0;
			let minZ = 0;
			let maxX = 0;
			let maxZ = 0;
			for (let i = 0; i < 4; i++) {
				const ox = cy * this.cx[i] + sy * this.cz[i];
				const oz = -sy * this.cx[i] + cy * this.cz[i];
				const off = ox * nx + oz * nz;
				if (off < minOff) {
					minOff = off;
					minX = ox;
					minZ = oz;
				}
				if (off > maxOff) {
					maxOff = off;
					maxX = ox;
					maxZ = oz;
				}
			}
			// Décalage latéral courant (la passe précédente a pu nous déplacer).
			const lat = this.road.lateral + (this.px - this.probe.x) * nx + (this.pz - this.probe.z) * nz;
			if (pass === 0 && hasR) {
				const pen = lat + maxOff - wr;
				if (pen > 0 && pen < 2.5) this.hitWall(-nx, -nz, pen, maxX, maxZ, dt);
			} else if (pass === 1 && hasL) {
				const pen = wl - (lat + minOff);
				if (pen > 0 && pen < 2.5) this.hitWall(nx, nz, pen, minX, minZ, dt);
			}
		}
	}

	/**
	 * Hauteur du sol moyennée sur l'empreinte du pneu (centre, flancs, avant, arrière) : une marche
	 * se franchit progressivement, une pente passe sans retard. Laisse `this.g.surface` au centre.
	 */
	private footprint(world: World, wx: number, wz: number, rx: number, rz: number, fx: number, fz: number): number {
		const g = this.g;
		world.groundAt(wx + rx * FOOT_W, wz + rz * FOOT_W, g);
		let sum = g.height * 0.18;
		world.groundAt(wx - rx * FOOT_W, wz - rz * FOOT_W, g);
		sum += g.height * 0.18;
		world.groundAt(wx + fx * FOOT_L, wz + fz * FOOT_L, g);
		sum += g.height * 0.14;
		world.groundAt(wx - fx * FOOT_L, wz - fz * FOOT_L, g);
		sum += g.height * 0.14;
		world.groundAt(wx, wz, g);
		return sum + g.height * 0.36;
	}

	/**
	 * Au pied d'une glissière ou d'une paroi proche, le bas-côté porte la voiture : une roue qui
	 * déborde de la chaussée ne descend pas à plus de 30 cm sous le niveau de la route, même si le
	 * terrain plonge déjà avant le mur.
	 */
	private supportFloor(wx: number, wz: number, gh: number): number {
		if (!this.hasRoad || !(this.supL || this.supR)) return gh;
		const s = this.sup;
		const dx = wx - s[0];
		const dz = wz - s[2];
		const lat = dx * s[6] + dz * s[7];
		if (lat > s[9] ? !this.supR : lat < -s[9] ? !this.supL : true) return gh;
		const road = s[1] + (dx * s[3] + dz * s[4]) * s[5] + lat * s[8];
		const floor = road - 0.3;
		return gh < floor ? floor : gh;
	}

	/**
	 * Rebond doux sur un mur. `n` = normale du mur vers la route ; (cx, cz) = coin en contact, relatif
	 * au centre. La vitesse vers le mur repart vers la route (restitution modérée, plafonnée), le
	 * frottement le long du mur reste faible, un choc de face freine plus mais la vitesse perdue est
	 * en partie déviée le long du mur (jamais d'arrêt net). Le cap se réaligne sur le mur, un peu
	 * tourné vers la route, en quelques centièmes de seconde (`wallTurn`) : pas de toupie.
	 */
	private hitWall(nx: number, nz: number, pen: number, cx: number, cz: number, dt: number) {
		const sy = Math.sin(this.yaw);
		const cy = Math.cos(this.yaw);
		const fwd = this.speed < 0 ? -1 : 1;
		// Coin arrière dans le mur (glisse) : la caisse pivote pour s'aligner, rotation bornée. Un coin
		// avant est traité par le réalignement du cap, plus bas.
		const k = cz * nx - cx * nz;
		if (Math.abs(k) > 0.3 && (-sy * cx - cy * cz) * fwd < 0) {
			const dpsi = clamp((0.45 * pen) / k, -0.03, 0.03);
			this.yaw += dpsi;
			pen -= dpsi * k;
		}
		// Recalage borné par frame : un mur qui « avance » d'un coup (fin de lisière, début de
		// glissière) repousse la voiture en quelques frames au lieu de la téléporter.
		if (pen > 0) {
			const push = Math.min(pen, 0.08 + 6 * dt);
			this.px += nx * push;
			this.pz += nz * push;
		}
		// Repère du mur : n vers la route, t le long du mur.
		const tx = -nz;
		const tz = nx;
		const vn = this.vx * nx + this.vz * nz;
		let vt = this.vx * tx + this.vz * tz;
		let out = vn;
		if (vn < 0) {
			const hit = -vn;
			if (hit > 0.8) this.impact = Math.max(this.impact, hit);
			const sp = Math.hypot(vn, vt);
			// Sens de marche le long du mur : celui de la vitesse, sinon celui du nez.
			const along = Math.abs(vt) > 0.5 ? Math.sign(vt) : Math.sign((-sy * tx - cy * tz) * fwd) || 1;
			// Frottement de l'impact (faible), puis déviation d'une partie de la vitesse perdue de face.
			const frontal = 1 - Math.abs(vt) / Math.max(sp, 1e-6);
			vt -= Math.sign(vt) * Math.min(Math.abs(vt), WALL.friction * hit);
			vt += along * WALL.deflect * hit * frontal;
			out = Math.min(Math.max(WALL.restitution * hit, Math.min(WALL.bounceMin, 0.8 * hit)), WALL.bounceMax);
			// Le volant reprend la main aussitôt, mais la rotation en cours vers le mur est amortie.
			const keepTurn = Math.max(0.2, 1 - hit * 0.08);
			this.turnSteer *= keepTurn;
			this.turnSlide *= keepTurn;
			this.turn = this.turnSteer + this.turnSlide;
			this.turnRate *= 0.5;
			this.turnSteerRate *= 0.5;
			// Réalignement du cap : nez (dans le sens de marche) parallèle au mur dans le sens où l'on
			// glisse, un peu tourné vers la route. La cible borne la rotation : jamais de toupie.
			if (Math.abs(this.speed) > 2) {
				const into = (sy * nx + cy * nz) * fwd; // composante du nez vers le mur
				const ahead = (-sy * tx - cy * tz) * fwd * along; // composante du nez dans le sens de glisse
				// Sortie dans l'axe du rebond : petite à haute vitesse le long du mur.
				const exit = clamp(Math.atan2(out, Math.abs(vt)), WALL.exitMin, WALL.exitMax);
				const need = Math.atan2(into, ahead) + exit;
				if (need > 0) {
					// d(avant·t)/dψ = -(droite·t) : sens de rotation qui amène le nez le long du mur.
					const s = Math.sign(-(cy * tx - sy * tz) * fwd * along) || 1;
					const total = s * Math.min(need, WALL.alignMax);
					if (Math.abs(total) > Math.abs(this.wallTurn)) this.wallTurn = total;
				}
			}
		}
		// Frottement continu le long du mur : faible, on peut frotter sans s'arrêter.
		vt = Math.abs(vt) > WALL.scrape * dt ? vt - Math.sign(vt) * WALL.scrape * dt : 0;
		this.vx = tx * vt + nx * out;
		this.vz = tz * vt + nz * out;
	}
}
