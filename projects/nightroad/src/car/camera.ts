// Caméra de poursuite façon slowroads : une perche de longueur à peu près fixe dont le cap suit la
// voiture avec un retard élastique (elle reste bien derrière dans les épingles), une visée qui
// s'ouvre vers l'intérieur des virages. Jamais sous le sol.
//
// Effets de vitesse (réglage joueur `speedFx`, curseurs `?tune` > Caméra), dans l'esprit des jeux de
// course mais sans fatiguer :
// - le FOV s'ouvre au-dessus de ~80 km/h, jusqu'à ~+10° à la vitesse de pointe de la voiture, un peu
//   plus en dérive, plafonné à +15° ; lissé par un ressort critique (ni à-coup, ni dépassement, ni
//   pompage) ; la perche raccourcit en partie pour que la voiture garde sa taille à l'écran ;
// - en dérive, la caméra pivote en retard vers la trajectoire : l'angle de glisse se voit ;
// - secousses : petites rotations (tangage, lacet, jamais de roulis) tirées d'un bruit lisse, qui
//   montent avec la vitesse, la dérive et le gravier, plus un ressort amorti qui encaisse les chocs.
// `prefers-reduced-motion` coupe les secousses et réduit l'élargissement du FOV.
import { MathUtils, Vector3, type PerspectiveCamera } from 'three';
import { registerTune } from '../core/tune';
import type { Car, CameraMode, ChaseCamera, CreateChaseCamera, World } from '../core/types';
import { clamp, damp, newGround } from '../core/util';

export const CHASE = Object.freeze({
	/** Longueur de perche et hauteur au-dessus de la voiture, à l'arrêt et à pleine vitesse. */
	distance: [5.9, 6.9] as const,
	height: [1.7, 1.95] as const,
	/** Vitesse (m/s) de référence pour « pleine vitesse » (géométrie de la perche). */
	speedRef: 50,
	/** Rappel du cap de la caméra vers son cap visé, 1/s. */
	yawRate: 3.2,
	/** Retard de cap maximal, rad : au-delà, la caméra est traînée. */
	maxLag: 0.6,
	/** Angle de dérive suivi au plus (limite douce), rad. */
	maxSlide: 0.8,
	/** Suivi vertical, 1/s. */
	heightRate: 5,
	/** Garde au sol visée (atteinte en douceur), et garde minimale stricte, m. */
	clearance: 0.6,
	hardClearance: 0.3,
	/** Visée : hauteur de l'ancre, avance (m) à l'arrêt et à pleine vitesse, déport dans les virages. */
	lookAhead: [2.5, 9] as const,
	lookSide: 1.8,
});

/** Plafonds durs, quels que soient les curseurs : élargissement total, bonus de dérive (°). */
export const FOV_CAP = 15;
export const DRIFT_FOV_CAP = 3;
/** Amplitude du bruit de secousse, secousse totale chocs compris (°), vibration verticale (m). */
export const SHAKE_AMP_CAP = 0.8;
export const SHAKE_CAP = 1.5;
export const LIFT_CAP = 0.08;
/** prefers-reduced-motion : part de l'élargissement du FOV conservée. */
export const REDUCED_WIDEN = 0.5;

/**
 * Effets de vitesse. Modifié en place par le panneau `?tune` : relu à chaque frame.
 * Angles en degrés, temps en secondes.
 */
export const SPEED_FX = {
	/** FOV de base (vertical), poursuite et pare-chocs. */
	fov: 58,
	bumperFov: 68,
	/** Élargissement à la vitesse de pointe de la voiture. */
	widen: 10,
	/** Seuil (km/h) : rien en dessous. */
	widenFrom: 80,
	/** Courbe de montée au-dessus du seuil : 1 = linéaire, plus = plus progressive. */
	widenCurve: 1.5,
	/** Lissage du FOV : temps de réponse du ressort (le retour se fait 1,5 × plus lentement). */
	smooth: 0.6,
	/** Compensation de distance : 0 = aucune, 1 = voiture de taille constante à l'écran. */
	compensate: 0.5,
	/** Bonus de FOV en dérive franche (plafonné à 3°). */
	driftFov: 2.5,
	/** Part de l'angle de dérive montrée en dérive franche (0 = la caméra suit le cap, 1 = la trajectoire). */
	driftFollow: 0.8,
	/** Retard du pivot en dérive. */
	pivotLag: 0.45,
	/** Secousses (rotation) à la vitesse de pointe, sur asphalte, en ligne droite. */
	shake: 0.18,
	/** Seuil (km/h) : les secousses de vitesse partent de là. */
	shakeFrom: 100,
	/** Fréquence dominante (Hz) au seuil et à la vitesse de pointe. */
	shakeHzLow: 6,
	shakeHzHigh: 9,
	/** Vibration verticale de la caméra à la vitesse de pointe (m). */
	shakeLift: 0.008,
	/** Surcroît en dérive ou en glisse (× l'amplitude). */
	shakeDrift: 0.25,
	/** Grain sur gravier ou herbe, dès ~20 km/h. */
	shakeRough: 0.1,
	/** À-coup d'un choc (crête à 8 m/s et plus ; tout choc donne au moins 30 %). */
	shakeImpact: 0.5,
	/** Part des secousses en vue pare-chocs. */
	bumperShake: 0.3,
	/** Respecter prefers-reduced-motion (coupe les secousses, réduit le FOV). */
	reducedMotion: true,
};
export type SpeedFx = typeof SPEED_FX;

registerTune('Caméra', SPEED_FX, {
	fov: [45, 75, 0.5],
	bumperFov: [55, 85, 0.5],
	widen: [0, 15, 0.5],
	widenFrom: [0, 200, 5],
	widenCurve: [1, 3, 0.05],
	smooth: [0.1, 2, 0.05],
	compensate: [0, 1, 0.05],
	driftFov: [0, DRIFT_FOV_CAP, 0.1],
	driftFollow: [0, 1, 0.05],
	pivotLag: [0.1, 1.5, 0.05],
	shake: [0, SHAKE_AMP_CAP, 0.01],
	shakeFrom: [0, 250, 5],
	shakeHzLow: [1, 20, 0.5],
	shakeHzHigh: [1, 25, 0.5],
	shakeLift: [0, 0.08, 0.005],
	shakeDrift: [0, 2, 0.05],
	shakeRough: [0, 0.5, 0.01],
	shakeImpact: [0, 1.2, 0.05],
	bumperShake: [0, 1, 0.05],
	reducedMotion: true,
});

const TAU = Math.PI * 2;
const DEG = Math.PI / 180;
const wrap = (a: number) => a - TAU * Math.floor((a + Math.PI) / TAU);
const smoothstep = (x: number, a: number, b: number) => {
	const t = clamp((x - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};

/** Élargissement visé du FOV (°) : vitesse horizontale v (m/s), vitesse de pointe (m/s), dérive 0..1. */
export function fovWiden(v: number, topSpeed: number, drift: number, p: Readonly<SpeedFx> = SPEED_FX): number {
	const from = p.widenFrom / 3.6;
	const t = Math.max(0, v - from) / Math.max(1, topSpeed - from);
	const speed = Math.max(0, p.widen) * Math.pow(t, Math.max(1, p.widenCurve));
	const bonus = clamp(p.driftFov, 0, DRIFT_FOV_CAP) * clamp(drift, 0, 1);
	return clamp(speed + bonus, 0, FOV_CAP);
}

/** Dérive franche 0..1 : angle cap/trajectoire beta (rad, signé), vitesse horizontale v (m/s). */
export function driftAmount(beta: number, v: number): number {
	const a = Math.abs(beta);
	// 4° → 22° ; s'efface vers 180° (marche arrière, fin de tête-à-queue).
	return smoothstep(a, 0.07, 0.38) * (1 - smoothstep(a, 2.2, 2.8)) * smoothstep(v, 6, 14);
}

/** Progression 0..1,2 des secousses de vitesse : 0 sous le seuil, 1 à la vitesse de pointe. */
export function shakeSpeed(v: number, topSpeed: number, p: Readonly<SpeedFx> = SPEED_FX): number {
	const from = p.shakeFrom / 3.6;
	return clamp(Math.max(0, v - from) / Math.max(1, topSpeed - from), 0, 1.2);
}

/** Amplitude visée du bruit de secousse (°) : monte avec la vitesse, plus en glisse et hors asphalte. */
export function shakeLevel(v: number, topSpeed: number, drift: number, rough: number, p: Readonly<SpeedFx> = SPEED_FX): number {
	const t = shakeSpeed(v, topSpeed, p);
	// Montée en t² au-dessus du seuil : à peine sensible au début, nette à fond.
	const base = Math.max(0, p.shake) * t * t + Math.max(0, p.shakeRough) * clamp(rough, 0, 1) * smoothstep(v, 2, 6);
	return Math.min(SHAKE_AMP_CAP, base * (1 + Math.max(0, p.shakeDrift) * clamp(drift, 0, 1)));
}

/** Fréquence dominante des secousses (Hz) : monte avec la vitesse. */
export function shakeHz(v: number, topSpeed: number, p: Readonly<SpeedFx> = SPEED_FX): number {
	return MathUtils.lerp(p.shakeHzLow, p.shakeHzHigh, clamp(shakeSpeed(v, topSpeed, p), 0, 1));
}

/** Bruit lisse dans [-1, 1] : trois sinus incommensurables autour de la fréquence dominante (phase en tours). */
function wobble(t: number, o: number) {
	return 0.55 * Math.sin(TAU * t + o) + 0.3 * Math.sin(TAU * 0.71 * t + 2.1 * o) + 0.15 * Math.sin(TAU * 1.37 * t + 3.7 * o);
}

interface Spring {
	x: number;
	v: number;
}

/**
 * Ressort critique (SmoothDamp) : suit `target` en ~`time` (90 %), sans à-coup au départ ni
 * dépassement. Stable quel que soit dt.
 */
function ease(s: Spring, target: number, time: number, dt: number, instant: boolean) {
	if (instant) {
		s.x = target;
		s.v = 0;
		return;
	}
	// ω = 4 / time : ~90 % du chemin fait au bout de `time`.
	const omega = 4 / Math.max(time, 0.02);
	const x = omega * dt;
	const e = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
	const change = s.x - target;
	const temp = (s.v + omega * change) * dt;
	s.v = (s.v - omega * temp) * e;
	let out = target + (change + temp) * e;
	if (target - s.x > 0 === out > target) {
		out = target;
		s.v = 0;
	}
	s.x = out;
	// Arrivé : valeur exacte (un FOV « fixe » l'est vraiment).
	if (Math.abs(s.x - target) < 1e-4 && Math.abs(s.v) < 1e-3) {
		s.x = target;
		s.v = 0;
	}
}

/** Support de caméra encaissant les chocs : ressort amorti (~4 Hz, bref), en degrés. */
const KICK_W = TAU * 4;
const KICK_Z = 0.55;
/** Vitesse initiale par degré de crête visé (crête ≈ 0,522 v0/ω pour cet amortissement). */
const KICK_GAIN = KICK_W / 0.522;
const KICK_CAP = 1.2;

function stepKick(k: Spring, dt: number) {
	const n = Math.ceil(dt * 240);
	const h = dt / n;
	for (let i = 0; i < n; i++) {
		k.v += (-KICK_W * KICK_W * k.x - 2 * KICK_Z * KICK_W * k.v) * h;
		k.x += k.v * h;
	}
	if (Math.abs(k.x) > KICK_CAP) {
		k.x = Math.sign(k.x) * KICK_CAP;
		k.v = 0;
	}
	if (Math.abs(k.x) < 1e-5 && Math.abs(k.v) < 1e-4) k.x = k.v = 0;
}

function reducedMotionQuery(): () => boolean {
	if (typeof matchMedia !== 'function') return () => false;
	const mq = matchMedia('(prefers-reduced-motion: reduce)');
	return () => mq.matches;
}

/** État des effets, lisible par les tests et en console (`nightroad.chase.fx`). */
export interface SpeedFxProbe {
	/** FOV actuel au-dessus de la base (°). */
	widen: number;
	/** Dérive franche lissée, 0..1. */
	drift: number;
	/** Part de l'angle de dérive suivie par la caméra (0..1). */
	follow: number;
	/** Secousse appliquée (°). */
	shakeYaw: number;
	shakePitch: number;
	/** Vibration verticale appliquée (m). */
	shakeLift: number;
	/** prefers-reduced-motion pris en compte à cette frame. */
	reduced: boolean;
}

export interface ChaseCameraRig extends ChaseCamera {
	readonly fx: Readonly<SpeedFxProbe>;
}

export interface ChaseCameraOptions {
	/** Remplace `prefers-reduced-motion` (tests). */
	reducedMotion?: () => boolean;
}

export function createChaseCameraRig(camera: PerspectiveCamera, opts: ChaseCameraOptions = {}): ChaseCameraRig {
	const reducedMotion = opts.reducedMotion ?? reducedMotionQuery();
	let mode: CameraMode = 'chase';
	let fxOn = true;
	let yaw = 0;
	let carYawPrev = 0;
	let turnRate = 0;
	let baseY = 0;
	let lift = 0;
	let distance: number = CHASE.distance[0];
	let accelLag = 0;
	let speedPrev = 0;
	let side = 0;
	let resnap = false;

	const widen: Spring = { x: 0, v: 0 };
	const drift: Spring = { x: 0, v: 0 };
	const follow: Spring = { x: 0, v: 0 };
	const kickP: Spring = { x: 0, v: 0 };
	const kickY: Spring = { x: 0, v: 0 };
	let rough = 0;
	let amp = 0;
	let phase = 0;
	let beta = 0;
	let lift0 = 0;
	const probe: SpeedFxProbe = { widen: 0, drift: 0, follow: 0, shakeYaw: 0, shakePitch: 0, shakeLift: 0, reduced: false };

	const ground = newGround();
	const look = new Vector3();
	/** Point d'accroche de la perche : suit la voiture par prédiction, lisse ses petits sauts (murs). */
	const anchor = new Vector3();

	function setFov(value: number) {
		if (camera.fov !== value) {
			camera.fov = value;
			camera.updateProjectionMatrix();
		}
	}

	/** Dérive, FOV, pivot, secousses : tout ce qui ne dépend pas de la géométrie de la perche. */
	function effects(dt: number, car: Car, carYaw: number, instant: boolean) {
		const s = car.state;
		const p = SPEED_FX;
		const vx = s.velocity.x;
		const vz = s.velocity.z;
		const v = Math.hypot(vx, vz);
		const top = car.specs.topSpeed;
		const reduced = p.reducedMotion && reducedMotion();
		const bumper = mode === 'bumper';

		// Angle de dérive : nul tant que la vitesse est trop faible pour avoir une direction fiable
		// (les gains en dépendant sont nuls bien avant ce seuil).
		beta = v > 0.5 ? wrap(Math.atan2(-vx, -vz) - carYaw) : 0;
		ease(drift, driftAmount(beta, v), 0.25, dt, instant);

		// Part de la dérive suivie : 0,5 en conduite normale, `driftFollow` en dérive franche ; rien à
		// l'arrêt, et on revient au cap au-delà de ~60° (tête-à-queue : la trajectoire n'a plus de sens).
		const fade = 1 - smoothstep(Math.abs(beta), 1.0, 1.6);
		const wantFollow = MathUtils.lerp(0.5, clamp(p.driftFollow, 0, 1), drift.x) * smoothstep(v, 3, 10) * fade;
		ease(follow, wantFollow, p.pivotLag, dt, instant);

		// FOV : vitesse + dérive, plafonné. Le retour vers la base est plus lent que l'ouverture.
		const wantWiden = fxOn ? fovWiden(v, top, drift.x, p) * (reduced ? REDUCED_WIDEN : 1) : 0;
		ease(widen, wantWiden, wantWiden < widen.x ? p.smooth * 1.5 : p.smooth, dt, instant);
		widen.x = clamp(widen.x, 0, FOV_CAP);

		// Secousses : amplitude lissée, bruit lisse à phase intégrée (changer la fréquence ne saute pas).
		const shaky = fxOn && !reduced;
		const gain = bumper ? clamp(p.bumperShake, 0, 1) : 1;
		const roughNow = s.surface === 'asphalt' ? 0 : 1;
		rough = instant ? roughNow : rough + (roughNow - rough) * damp(4, dt);
		const wantAmp = shaky ? shakeLevel(v, top, Math.max(drift.x, s.slip), rough, p) * gain : 0;
		amp = instant ? wantAmp : amp + (wantAmp - amp) * damp(3, dt);
		if (wantAmp === 0 && amp < 1e-4) amp = 0;
		const wantLift = shaky ? clamp(p.shakeLift, 0, LIFT_CAP) * Math.min(1, shakeSpeed(v, top, p) + 0.5 * rough * smoothstep(v, 2, 6)) * gain : 0;
		lift0 = instant ? wantLift : lift0 + (wantLift - lift0) * damp(3, dt);
		if (wantLift === 0 && lift0 < 1e-5) lift0 = 0;
		phase += dt * clamp(shakeHz(v, top, p), 0, 30);

		// Chocs : coup de vitesse sur un ressort amorti, la position reste continue.
		if (instant) kickP.x = kickP.v = kickY.x = kickY.v = 0;
		else {
			if (shaky && s.impact > 0.5) {
				const peak = clamp(p.shakeImpact, 0, 1.2) * clamp(s.impact / 8, 0.3, 1) * gain;
				kickP.v -= peak * KICK_GAIN;
				kickY.v += peak * KICK_GAIN * 0.4 * (Math.sin(phase * 7.3) >= 0 ? 1 : -1);
			}
			stepKick(kickP, dt);
			stepKick(kickY, dt);
		}

		probe.widen = widen.x;
		probe.drift = drift.x;
		probe.follow = follow.x;
		probe.reduced = reduced;
		probe.shakePitch = clamp(amp * wobble(phase, 0.3) + kickP.x, -SHAKE_CAP, SHAKE_CAP);
		probe.shakeYaw = clamp(amp * 0.7 * wobble(phase * 0.83, 1.7) + kickY.x, -SHAKE_CAP, SHAKE_CAP);
		probe.shakeLift = lift0 === 0 ? 0 : lift0 * wobble(phase * 1.19, 2.9);
	}

	function place(dt: number, car: Car, world: World, instant: boolean) {
		const s = car.state;
		const p = SPEED_FX;
		const f = s.forward;
		const k = clamp(Math.abs(s.speed) / CHASE.speedRef, 0, 1);
		const carYaw = Math.atan2(-f.x, -f.z);

		// Vitesse de lacet (pour la visée) et accélération (pour l'élasticité de la perche).
		if (instant || dt <= 0) {
			turnRate = 0;
			accelLag = 0;
		} else {
			turnRate += (wrap(carYaw - carYawPrev) / dt - turnRate) * damp(4, dt);
			accelLag += (clamp((s.speed - speedPrev) / dt, -10, 10) - accelLag) * damp(3, dt);
		}
		carYawPrev = carYaw;
		speedPrev = s.speed;

		effects(dt, car, carYaw, instant);

		if (mode === 'bumper') {
			car.anchors.bumperCam.getWorldPosition(camera.position);
			car.anchors.bumperCam.getWorldQuaternion(camera.quaternion);
			camera.position.y += probe.shakeLift;
			const floor = world.groundAt(camera.position.x, camera.position.z, ground).height + 0.25;
			if (camera.position.y < floor) camera.position.y = floor;
			if (probe.shakeYaw !== 0) camera.rotateY(probe.shakeYaw * DEG);
			if (probe.shakePitch !== 0) camera.rotateX(probe.shakePitch * DEG);
			setFov(p.bumperFov + widen.x);
			return;
		}

		// Cap visé : celui de la caisse, tiré vers la trajectoire (davantage en dérive, pour que l'angle
		// de glisse se voie). Limite douce : jamais plus de maxSlide.
		const slide = follow.x * CHASE.maxSlide * Math.tanh(beta / CHASE.maxSlide);
		const target = carYaw + slide;
		if (instant) yaw = target;
		else {
			// En dérive, la caméra pivote plus lentement : retard doux, sans à-coup.
			const lagTime = MathUtils.lerp(1 / CHASE.yawRate, Math.max(p.pivotLag, 1 / CHASE.yawRate), drift.x);
			yaw += wrap(target - yaw) * damp(1 / lagTime, dt);
			const lag = wrap(target - yaw);
			if (Math.abs(lag) > CHASE.maxLag) yaw = target - Math.sign(lag) * CHASE.maxLag;
		}

		// Hauteur de référence lissée : les bosses et les sauts ne secouent pas l'image.
		const y = s.position.y;
		if (instant) baseY = y;
		else {
			baseY += (y - baseY) * damp(CHASE.heightRate, dt);
			baseY = clamp(baseY, y - 1.2, y + 1.2);
		}

		if (instant) anchor.copy(s.position);
		else {
			anchor.addScaledVector(s.velocity, dt).lerp(s.position, damp(12, dt));
			if (anchor.distanceToSquared(s.position) > 2.25) anchor.copy(s.position);
		}
		const ax = anchor.x - s.position.x;
		const az = anchor.z - s.position.z;

		const wantDist = MathUtils.lerp(CHASE.distance[0], CHASE.distance[1], k) + clamp(accelLag * 0.06, -0.4, 0.5);
		distance = instant ? wantDist : distance + (wantDist - distance) * damp(3, dt);
		// Compensation du FOV : la perche raccourcit (longueur et hauteur) d'une part de ce qu'il faut
		// pour que la voiture garde sa taille à l'écran.
		const half = (p.fov * DEG) / 2;
		const comp = MathUtils.lerp(1, Math.tan(half) / Math.tan(half + (widen.x * DEG) / 2), clamp(p.compensate, 0, 1));
		const boom = distance * comp;
		const bx = Math.sin(yaw);
		const bz = Math.cos(yaw);
		const px = anchor.x + bx * boom;
		const pz = anchor.z + bz * boom;
		let py = baseY + MathUtils.lerp(CHASE.height[0], CHASE.height[1], k) * comp;

		// Sol sous la caméra et à mi-perche : on monte vite mais sans saut, on redescend en douceur.
		// Plancher dur plus bas : jamais sous le terrain, même pendant la montée.
		const ground1 = world.groundAt(px, pz, ground).height;
		const g1 = ground1 + CHASE.clearance;
		const g2 = world.groundAt(anchor.x + bx * boom * 0.5, anchor.z + bz * boom * 0.5, ground).height + CHASE.clearance + 0.3;
		const need = Math.max(0, Math.max(g1, g2) - py);
		lift = instant ? need : lift + (need - lift) * damp(need > lift ? 10 : 1.5, dt);
		// Vibration de la route : translation verticale pure (la visée suit plus bas).
		py += lift + probe.shakeLift;
		const floor = ground1 + CHASE.hardClearance;
		if (py < floor) py = floor;
		camera.position.set(px, py, pz);

		// Visée : l'ancre, un peu devant (dans l'axe visé), et vers l'intérieur du virage.
		const wantSide = clamp(-turnRate * CHASE.lookSide, -CHASE.lookSide, CHASE.lookSide) * clamp(s.speed / 6, 0, 1);
		side = instant ? wantSide : side + (wantSide - side) * damp(2.5, dt);
		const ahead = MathUtils.lerp(CHASE.lookAhead[0], CHASE.lookAhead[1], k) * (s.speed >= 0 ? 1 : 0.3);
		car.anchors.cameraTarget.getWorldPosition(look);
		const fx = -Math.sin(target);
		const fz = -Math.cos(target);
		look.x += fx * ahead - fz * side + ax;
		look.y += probe.shakeLift;
		look.z += fz * ahead + fx * side + az;

		// Secousses : on tourne la visée (azimut, élévation) puis lookAt avec le haut du monde, donc
		// l'horizon ne roule jamais.
		if (probe.shakeYaw !== 0 || probe.shakePitch !== 0) {
			const dx = look.x - px;
			const dy = look.y - py;
			const dz = look.z - pz;
			const r = Math.hypot(dx, dy, dz);
			const az2 = Math.atan2(dx, dz) + probe.shakeYaw * DEG;
			const el = Math.atan2(dy, Math.hypot(dx, dz)) + probe.shakePitch * DEG;
			const ce = Math.cos(el) * r;
			look.set(px + Math.sin(az2) * ce, py + Math.sin(el) * r, pz + Math.cos(az2) * ce);
		}
		camera.up.set(0, 1, 0);
		camera.lookAt(look);
		setFov(p.fov + widen.x);
	}

	return {
		get mode() {
			return mode;
		},
		get fx() {
			return probe;
		},
		setMode(m) {
			if (m !== mode) resnap = true;
			mode = m;
		},
		setSpeedFx(on) {
			fxOn = on;
		},
		update(dt, car, world) {
			place(dt, car, world, resnap);
			resnap = false;
		},
		snap(car, world) {
			place(0, car, world, true);
		},
	};
}

export const createChaseCamera: CreateChaseCamera = (camera) => createChaseCameraRig(camera);
