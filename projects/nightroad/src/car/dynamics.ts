// Physique arcade de la Civic, sans bibliothèque :
// - plan : modèle « bicyclette » à lacet piloté (le lacet suit le braquage dans la limite d'adhérence,
//   d'où un sous-virage doux), adhérence latérale de Coulomb, frein à main qui fait glisser l'arrière ;
// - vertical : quatre ressorts amortis sous les roues (pilonnement, tangage, roulis), posés sur
//   `world.groundAt`, avec décollages et réceptions ;
// - murs : `world.project` donne les obstacles durs, on glisse le long.
// Zéro allocation par frame : tout l'état est en champs numériques.
import { Vector3 } from 'three';
import type { CarInput, Ground, RoadProjection, Surface, World } from '../core/types';
import { newGround, newRoadProjection } from '../core/util';
import { Engine, GEARBOX, Transmission, engineBrakeAt, overallRatio, wheelRpm } from './drivetrain';

const G = 9.81;
const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);

export const CHASSIS = Object.freeze({
	mass: 1100,
	wheelbase: 2.62,
	/** Demi-voie, centre des roues. */
	halfTrack: 0.735,
	/** Gabarit contre les murs : demi-largeur, porte-à-faux depuis l'origine. */
	halfWidth: 0.85,
	front: 2.16,
	rear: 2.01,
	frontWeight: 0.61,
	cgHeight: 0.5,
	/** Cx·S effectif, m² (un peu forcé pour plafonner vers 200 km/h). */
	dragArea: 0.95,
	/** Moments d'inertie tangage / roulis, kg·m². */
	pitchInertia: 1750,
	rollInertia: 450,
});

export const SUSPENSION = Object.freeze({
	/** Compression statique, m. */
	sag: 0.08,
	damping: 0.55,
	/** Course au-delà du statique avant la butée. */
	bump: 0.06,
	bumpStiffness: 8,
	/** Enfoncement maximal au-delà du statique : on ne traverse jamais le sol. */
	hard: 0.15,
	/** Gains visuels du tangage (freinage, accélération) et du roulis (virage). */
	pitchGain: 1.6,
	rollGain: 0.6,
});

export const STEERING = Object.freeze({
	/** Braquage maximal des roues à l'arrêt, rad. */
	lock: 0.58,
	/** Accélération latérale (×g) visée à pleine butée : un peu au-delà de l'adhérence. */
	target: 1.15,
	/** Filtre du braquage, 1/s. */
	rate: 10,
});

/** Adhérence relative selon le revêtement. */
export const GRIP: Readonly<Record<Surface, number>> = Object.freeze({ asphalt: 1, gravel: 0.66, grass: 0.5 });
const ROLLING: Readonly<Record<Surface, number>> = Object.freeze({ asphalt: 0.014, gravel: 0.045, grass: 0.075 });

const BRAKE_DECEL = 9.2;
const HANDBRAKE_DECEL = 3.2;
const HANDBRAKE_KICK = 0.7;
const HANDBRAKE_GRIP = 0.4;
/** Angle de dérive au-delà duquel on ramène la caisse : jamais de tête-à-queue. */
const BETA_MAX = 0.38;
const MAX_STEP = 1 / 100;
/** Un mur à moins de cette distance du bord de chaussée (m) porte le bas-côté. */
const SUPPORT_REACH = 2.2;
/** Demi-largeur et demi-longueur de l'empreinte du pneu sondée sous chaque roue, m. */
const FOOT_W = 0.09;
const FOOT_L = 0.12;
const RHO = 1.225;

// Roues : 0 AVG, 1 AVD, 2 ARG, 3 ARD (x droite, z arrière).
const HT = CHASSIS.halfTrack;
const HL = CHASSIS.wheelbase / 2;
export const WHEEL_X = [-HT, HT, -HT, HT] as const;
export const WHEEL_Z = [-HL, -HL, HL, HL] as const;
const CORNER_X = [-CHASSIS.halfWidth, CHASSIS.halfWidth, -CHASSIS.halfWidth, CHASSIS.halfWidth] as const;
const CORNER_Z = [-CHASSIS.front, -CHASSIS.front, CHASSIS.rear, CHASSIS.rear] as const;

const M = CHASSIS.mass;
const L = CHASSIS.wheelbase;
const K = (M * G) / (4 * SUSPENSION.sag);
const D = SUSPENSION.damping * 2 * Math.sqrt((K * M) / 4);
const KB = K * SUSPENSION.bumpStiffness;
const SAG = SUSPENSION.sag;
const BUMP = SAG + SUSPENSION.bump;
const HARD = SAG + SUSPENSION.hard;
const R = GEARBOX.wheelRadius;

/** Braquage maximal (rad) à la vitesse |u| : pleine butée ≈ un peu plus que l'adhérence. */
export function steerLimit(speed: number): number {
	const u2 = Math.max(speed * speed, 1);
	return clamp(Math.atan((L * STEERING.target * G) / u2), 0.006, STEERING.lock);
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
	/** Vitesse de lacet vers la droite, rad/s (= -dyaw/dt). */
	turn = 0;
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
	/** Pédales appliquées (en marche arrière, le frein accélère). */
	throttle = 0;
	brake = 0;
	handbrake = false;
	slip = 0;
	/** Patinage des roues avant 0..1. */
	spin = 0;
	airborne = false;
	impact = 0;
	surface: Surface = 'asphalt';
	readonly compression: number[] = [SAG, SAG, SAG, SAG];
	readonly contact: boolean[] = [true, true, true, true];
	readonly ground: number[] = [0, 0, 0, 0];
	readonly trans = new Transmission();
	readonly engine = new Engine();
	readonly road: RoadProjection = newRoadProjection();
	hasRoad = false;

	private readonly g: Ground = newGround();
	private readonly probe = new Vector3();
	private fresh = true;
	private airTime = 0;
	private stepSlip = 0;
	/** Repère de chaussée de la dernière projection (voir `supportFloor`). */
	private readonly sup = new Float64Array(10);
	private supL = false;
	private supR = false;

	reset(position: Vector3, heading: Vector3) {
		this.px = position.x;
		this.py = position.y;
		this.pz = position.z;
		this.yaw = Math.atan2(-heading.x, -heading.z);
		this.pitch = Math.asin(clamp(heading.y, -0.5, 0.5));
		this.roll = 0;
		this.vx = this.vy = this.vz = 0;
		this.turn = this.pitchRate = this.rollRate = 0;
		this.steer = this.steerAngle = 0;
		this.speed = this.lateral = this.accel = this.latAccel = 0;
		this.throttle = this.brake = 0;
		this.slip = this.spin = this.impact = 0;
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
		this.steer += (clamp(input.steer || 0, -1, 1) - this.steer) * (1 - Math.exp(-STEERING.rate * dt));

		const n = Math.min(8, Math.ceil(dt / MAX_STEP - 1e-6));
		const h = dt / n;
		let slip = 0;
		for (let i = 0; i < n; i++) {
			this.step(h, world);
			if (this.stepSlip > slip) slip = this.stepSlip;
		}
		this.collide(world, dt);

		const grounded = this.contact[0] || this.contact[1] || this.contact[2] || this.contact[3];
		this.airTime = grounded ? 0 : this.airTime + dt;
		this.airborne = this.airTime > 0.08;
		this.slip += (slip - this.slip) * (1 - Math.exp(-(slip > this.slip ? 14 : 6) * dt));
		if (!Number.isFinite(this.px + this.py + this.pz + this.vx + this.vy + this.vz + this.yaw)) this.recover();
	}

	/** Pose la caisse à plat sur le sol sous les quatre roues (après un reset). */
	private settle(world: World) {
		const sy = Math.sin(this.yaw);
		const cy = Math.cos(this.yaw);
		for (let i = 0; i < 4; i++) {
			const lx = WHEEL_X[i];
			const lz = WHEEL_Z[i];
			world.groundAt(this.px + cy * lx + sy * lz, this.pz - sy * lx + cy * lz, this.g);
			this.ground[i] = Number.isFinite(this.g.height) ? this.g.height : Number.isFinite(this.py) ? this.py : 0;
			this.compression[i] = SAG;
			this.contact[i] = true;
			if (i === 0) this.surface = this.g.surface;
		}
		const gr = this.ground;
		this.py = (gr[0] + gr[1] + gr[2] + gr[3]) / 4;
		this.pitch = Math.atan2((gr[0] + gr[1] - gr[2] - gr[3]) / 2, L);
		this.roll = Math.atan2((gr[1] + gr[3] - gr[0] - gr[2]) / 2, 2 * HT);
		this.vy = this.pitchRate = this.rollRate = 0;
		this.fresh = false;
	}

	private recover() {
		this.probe.set(Number.isFinite(this.px) ? this.px : 0, 0, Number.isFinite(this.pz) ? this.pz : 0);
		this.vx = this.vy = this.vz = 0;
		this.turn = this.pitchRate = this.rollRate = this.pitch = this.roll = 0;
		if (!Number.isFinite(this.yaw)) this.yaw = 0;
		this.px = this.probe.x;
		this.pz = this.probe.z;
		this.fresh = true;
	}

	private step(h: number, world: World) {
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
			const lx = WHEEL_X[i];
			const lz = WHEEL_Z[i];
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
			const mu = GRIP[surf];
			if (i < 2) {
				muF += mu * 0.5;
				if (frontSurface === null || mu < GRIP[frontSurface]) frontSurface = surf;
			} else muR += mu * 0.5;
			crr += ROLLING[surf] * 0.25;

			const yc = this.py - lz * sp + lx * sr;
			const vc = this.vy - lz * cp * this.pitchRate + lx * cr * this.rollRate;
			const c = gh - yc + SAG;
			this.compression[i] = c;
			if (c > 0) {
				let f = K * c + D * (gv - vc);
				if (c > BUMP) f += KB * (c - BUMP);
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

		/* ── Longitudinal : moteur, freins, résistances ── */
		let u = this.vx * fx + this.vz * fz;
		let v = this.vx * rx + this.vz * rz;
		const u0 = u;
		const gear = this.trans.gear;
		const dir = gear === -1 ? -1 : 1;
		const ratio = overallRatio(gear);
		const slopeF = (gr[0] + gr[1] - gr[2] - gr[3]) / 2 / L;
		const slopeR = (gr[1] + gr[3] - gr[0] - gr[2]) / 2 / (2 * HT);

		let thr = this.throttle;
		if (gear === -1 && -u > GEARBOX.reverseTop) thr *= clamp(1 - (-u - GEARBOX.reverseTop), 0, 1);
		// Patinage, ou roues avant en l'air : le moteur s'emballe un peu (ça s'entend).
		const wheel = wheelRpm(u, gear) * (1 + 0.6 * this.spin + (nF === 0 ? 0.3 * thr : 0));
		const rpm = this.engine.update(h, wheel, thr, this.trans.shifting);
		let torque = this.engine.torque(thr, wheel);
		if (this.trans.shifting) torque *= GEARBOX.shiftTorque;
		let drive = (torque * ratio * GEARBOX.efficiency) / R;
		// Traction avant : la charge sur l'avant baisse quand on accélère.
		const frontLoad = M * G * CHASSIS.frontWeight - (M * this.accel * CHASSIS.cgHeight) / L;
		const traction = Math.max(0, muF * frontLoad * fc * 1.1);
		let spin = 0;
		if (drive > traction) {
			spin = (drive - traction) / Math.max(traction, 800);
			drive = traction;
		}
		this.spin = spin > 1 ? 1 : spin;
		drive *= dir;

		const muAvg = muF * 0.6 + muR * 0.4;
		const brakeF = this.brake * M * BRAKE_DECEL * Math.min(1, muAvg) * ac;
		const hbF = this.handbrake ? M * HANDBRAKE_DECEL * muR * rc : 0;
		const rollF = crr * M * G * ac;
		const engineBrake = u * dir > 0.5 ? ((engineBrakeAt(rpm) * (1 - thr) * ratio * GEARBOX.efficiency) / R) * fc : 0;
		const hold = this.throttle < 0.02 && Math.abs(u) < 0.8 ? M * 3 * ac : 0;
		const drag = 0.5 * RHO * CHASSIS.dragArea * u * Math.abs(u);
		const grav = ((-M * G * slopeF) / Math.sqrt(1 + slopeF * slopeF)) * ac;

		u += ((drive + grav - drag) / M) * h;
		const resist = ((brakeF + hbF + rollF + engineBrake + hold) / M) * h;
		if (Math.abs(u) <= resist) u = 0;
		else u -= Math.sign(u) * resist;
		// Blocage : demande de freinage au-delà de l'adhérence (gravier, herbe).
		const lock = Math.abs(u) > 2 ? clamp((this.brake * BRAKE_DECEL - muAvg * G) / 4, 0, 1) : 0;

		/* ── Lacet : suit le braquage dans la limite d'adhérence ── */
		const absU = Math.abs(u);
		const delta = this.steer * steerLimit(absU);
		this.steerAngle = delta;
		const rKin = (u * Math.tan(delta)) / L;
		const muC = muF * 0.55 + muR * 0.45;
		const rLim = (muC * G * 0.95) / Math.max(absU, 0.5);
		let rTarget = clamp(rKin, -rLim, rLim);
		const under = Math.abs(rKin) > rLim ? 1 - rLim / Math.abs(rKin) : 0;
		let latGrip = muC * G * ac;
		const beta = u > 3 ? Math.atan2(v, u) : 0;
		if (this.handbrake && absU > 3 && rc > 0) {
			const side = Math.abs(this.steer) > 0.05 ? Math.sign(this.steer) : Math.sign(this.turn);
			rTarget += side * HANDBRAKE_KICK * Math.min(1, absU / 12) * Math.max(0, 1 - Math.abs(beta) / BETA_MAX);
			latGrip *= HANDBRAKE_GRIP;
		}
		if (beta > BETA_MAX || beta < -BETA_MAX) {
			rTarget += 6 * (beta - clamp(beta, -BETA_MAX, BETA_MAX));
			latGrip *= 1.8;
		}
		if (fc > 0) this.turn += (rTarget - this.turn) * (1 - Math.exp(-(4 + 4 * muF) * fc * h));
		else this.turn *= 1 - 0.4 * h;
		this.turn = clamp(this.turn, -2.5, 2.5);
		this.yaw -= this.turn * h;

		// La vitesse monde ne tourne pas avec la caisse : on la réexprime dans le nouveau repère.
		const wx = fx * u + rx * v;
		const wz = fz * u + rz * v;
		const sy2 = Math.sin(this.yaw);
		const cy2 = Math.cos(this.yaw);
		u = -wx * sy2 - wz * cy2;
		v = wx * cy2 - wz * sy2;
		// Dévers, puis adhérence latérale (Coulomb).
		v -= G * slopeR * 0.6 * ac * h;
		const grip = latGrip * h;
		v = v > grip ? v - grip : v < -grip ? v + grip : 0;
		this.vx = -sy2 * u + cy2 * v;
		this.vz = -cy2 * u - sy2 * v;

		const k = 1 - Math.exp(-8 * h);
		this.accel += ((u - u0) / h - this.accel) * k;
		this.latAccel += (u * this.turn - this.latAccel) * k;
		this.speed = u;
		this.lateral = v;

		/* ── Vertical : pilonnement, tangage, roulis ── */
		this.vy += (sumF / M - G) * h;
		this.pitchRate += ((tqP + M * this.accel * CHASSIS.cgHeight * SUSPENSION.pitchGain) / CHASSIS.pitchInertia) * h;
		this.rollRate += ((tqR + M * this.latAccel * CHASSIS.cgHeight * SUSPENSION.rollGain) / CHASSIS.rollInertia) * h;
		if (ac === 0) {
			// En l'air : la caisse se recale doucement sur le sol en dessous (réception à plat).
			const gp = Math.atan2(slopeF * L, L);
			const gRoll = Math.atan2(slopeR * 2 * HT, 2 * HT);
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
			const c = gr[i] - (this.py - WHEEL_Z[i] * sp2 + WHEEL_X[i] * sr2) + SAG;
			if (c - HARD > lift) lift = c - HARD;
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

		const sideSlip = clamp((Math.abs(v) - 0.4) / 2.5, 0, 1);
		const understeer = clamp(under * 1.6, 0, 1) * clamp((absU - 5) / 8, 0, 1);
		this.stepSlip = Math.max(this.spin * 0.7, sideSlip, understeer, lock);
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
				const ox = cy * CORNER_X[i] + sy * CORNER_Z[i];
				const oz = -sy * CORNER_X[i] + cy * CORNER_Z[i];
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

	/** `n` = normale du mur vers la route ; (cx, cz) = coin en contact, relatif au centre. */
	private hitWall(nx: number, nz: number, pen: number, cx: number, cz: number, dt: number) {
		// Une partie de la pénétration se résout en tournant la caisse pour l'aligner sur le mur.
		const k = cz * nx - cx * nz;
		if (Math.abs(k) > 0.3) {
			const dpsi = clamp((0.45 * pen) / k, -0.04, 0.04);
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
		const vn = this.vx * nx + this.vz * nz;
		let tx = this.vx - nx * vn;
		let tz = this.vz - nz * vn;
		const tLen = Math.hypot(tx, tz);
		let loss = 1.2 * dt;
		let bounce = 0;
		if (vn < 0) {
			const hit = -vn;
			if (hit > 0.8) this.impact = Math.max(this.impact, hit);
			bounce = hit * 0.15;
			loss += 0.35 * hit;
			this.turn *= Math.max(0, 1 - hit * 0.08);
		} else bounce = vn;
		const keep = tLen > 1e-6 ? Math.max(0, tLen - loss) / tLen : 0;
		tx *= keep;
		tz *= keep;
		this.vx = tx + nx * bounce;
		this.vz = tz + nz * bounce;
	}
}
