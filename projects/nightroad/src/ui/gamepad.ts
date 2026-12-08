// Manette (Gamepad API, disposition « standard »). Interrogée une fois par frame depuis ui.update.
// Mise en forme des axes (zone morte radiale, courbes) et vibrations, réglables avec ?tune.
import { registerTune } from '../core/tune';
import type { CarState } from '../core/types';
import type { Controls } from './input';

/** Indices des boutons de la disposition standard (W3C). */
export const PAD = {
	A: 0,
	B: 1,
	X: 2,
	Y: 3,
	LB: 4,
	RB: 5,
	LT: 6,
	RT: 7,
	BACK: 8,
	START: 9,
	UP: 12,
	DOWN: 13,
	LEFT: 14,
	RIGHT: 15,
} as const;

/** Réglages de la manette, modifiés en place par le panneau `?tune` : relus à chaque frame. */
export const PAD_TUNE = {
	/** Stick : zone morte radiale (rayon), bord extérieur (butée atteinte avant le bord physique). */
	stickDead: 0.1,
	stickOuter: 0.96,
	/** Courbe du stick : 1 = linéaire, 2 = très fin au centre. */
	stickExpo: 1.7,
	/** Gâchettes : zone morte basse, butée haute, courbes. */
	triggerDead: 0.05,
	triggerOuter: 0.97,
	throttleExpo: 1.35,
	brakeExpo: 1.5,
	/** Vibrations : interrupteur général, puis dosages 0..1. */
	rumble: true,
	rumbleSlip: 0.3,
	rumbleGravel: 0.28,
	rumbleGrass: 0.14,
	rumbleImpact: 0.9,
};
export type PadTuning = typeof PAD_TUNE;

registerTune('Manette', PAD_TUNE, {
	stickDead: [0, 0.4, 0.01],
	stickOuter: [0.6, 1, 0.01],
	stickExpo: [1, 3, 0.05],
	triggerDead: [0, 0.3, 0.01],
	triggerOuter: [0.6, 1, 0.01],
	throttleExpo: [1, 3, 0.05],
	brakeExpo: [1, 3, 0.05],
	rumble: true,
	rumbleSlip: [0, 1, 0.01],
	rumbleGravel: [0, 1, 0.01],
	rumbleGrass: [0, 1, 0.01],
	rumbleImpact: [0, 1, 0.01],
});

const clamp = (v: number, lo: number, hi: number) => (v < lo ? lo : v > hi ? hi : v);
const smoothstep = (a: number, b: number, x: number) => {
	const t = clamp((x - a) / (b - a), 0, 1);
	return t * t * (3 - 2 * t);
};

/**
 * Braquage depuis le stick gauche. Zone morte RADIALE mise à l'échelle : la norme du stick est
 * ramenée de [dead, outer] à [0, 1], donc la sortie part de 0 au bord de la zone morte (pas de saut)
 * et atteint ±1 avant le bord physique. Puis courbe |x|^expo : petites corrections fines.
 */
export function stickSteer(x: number, y: number, t: Readonly<PadTuning> = PAD_TUNE): number {
	const m = Math.hypot(x, y);
	const dead = clamp(t.stickDead, 0, 0.9);
	if (!(m > dead)) return 0;
	const outer = Math.max(dead + 0.01, Math.min(1, t.stickOuter));
	const s = clamp((m - dead) / (outer - dead), 0, 1);
	const u = clamp((x / m) * s, -1, 1);
	return Math.sign(u) * Math.pow(Math.abs(u), Math.max(1, t.stickExpo));
}

/** Gâchette 0..1 : zone morte basse, butée un peu avant le fond, courbe. */
export function triggerCurve(v: number, dead: number, outer: number, expo: number): number {
	if (!(v > dead)) return 0;
	const u = clamp((v - dead) / Math.max(0.01, outer - dead), 0, 1);
	return Math.pow(u, Math.max(1, expo));
}

/* ── Vibrations ──────────────────────────────────────────────────────────────── */

/** Commande de vibration : deux moteurs 0..1 et une durée courte (ms). */
export interface RumbleCmd {
	strong: number;
	weak: number;
	duration: number;
}

/** Vibrations « ambiance » : jamais plus longues que ça, renouvelées tant que la cause dure. */
const PULSE_MS = 160;
/** Intervalle minimal entre deux renouvellements, s. */
const RESEND = 0.1;

/**
 * Décide des vibrations à partir de l'état de la voiture. Logique pure (pas d'API) : `step` rend
 * une commande à envoyer, `'stop'` pour couper, ou null (rien à faire).
 * - glisse : moteur léger (`weak`), selon `slip` et la vitesse ;
 * - gravier, herbe : moteur lourd (`strong`), granuleux, selon la vitesse ;
 * - choc : impulsion brève, prioritaire, selon `impact` ;
 * - jamais permanentes : chaque commande dure ≤ 160 ms (ou ~250 ms pour un choc) et une vibration
 *   continue s'atténue après quelques secondes ; coupées dès que `active` passe à false (pause).
 */
export class RumbleLogic {
	readonly cmd: RumbleCmd = { strong: 0, weak: 0, duration: 0 };
	private clock = 0;
	private lastSend = -1;
	private lastStrong = 0;
	private lastWeak = 0;
	private busyUntil = 0;
	private lastImpact = -1;
	private sustain = 0;
	private on = false;
	private seed = 0x1234567;

	constructor(private readonly t: Readonly<PadTuning> = PAD_TUNE) {}

	private rand(): number {
		let x = this.seed | 0;
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		this.seed = x;
		return (x >>> 0) / 4294967296;
	}

	/** Oublie tout (vibration coupée par ailleurs). */
	reset(): void {
		this.on = false;
		this.lastSend = -1;
		this.lastStrong = this.lastWeak = 0;
		this.busyUntil = this.clock;
		this.sustain = 0;
	}

	step(dt: number, s: Readonly<CarState>, active: boolean): RumbleCmd | 'stop' | null {
		this.clock += dt;
		const t = this.t;
		if (!active || !t.rumble) {
			if (!this.on) return null;
			this.reset();
			return 'stop';
		}
		const c = this.cmd;
		const speed = Math.abs(s.speed);

		// Choc : impulsion brève, prioritaire sur le reste.
		const hit = smoothstep(0.6, 14, s.impact);
		if (hit > 0 && t.rumbleImpact > 0 && this.clock - this.lastImpact > 0.12) {
			this.lastImpact = this.clock;
			c.strong = clamp(t.rumbleImpact * (0.35 + 0.65 * hit), 0, 1);
			c.weak = clamp(c.strong * 0.6, 0, 1);
			c.duration = Math.round(90 + 160 * hit);
			this.busyUntil = this.clock + c.duration / 1000;
			this.lastSend = this.clock;
			this.lastStrong = c.strong;
			this.lastWeak = c.weak;
			this.on = true;
			return c;
		}
		if (this.clock < this.busyUntil) return null;

		// Ambiance : glisse (léger) et revêtement (lourd, granuleux).
		let weak = 0;
		let strong = 0;
		if (!s.airborne) {
			const v = smoothstep(1, 14, speed);
			weak = t.rumbleSlip * smoothstep(0.25, 0.85, s.slip) * smoothstep(2, 10, speed);
			if (s.surface === 'gravel') strong = t.rumbleGravel * v * (0.7 + 0.3 * this.rand());
			else if (s.surface === 'grass') strong = t.rumbleGrass * v * (0.8 + 0.2 * this.rand());
		}
		const any = weak > 0.02 || strong > 0.02;
		this.sustain = any ? this.sustain + dt : 0;
		const fade = 1 - 0.6 * smoothstep(2.5, 6, this.sustain);
		weak = clamp(weak * fade, 0, 1);
		strong = clamp(strong * fade, 0, 1);

		if (!any) {
			if (!this.on) return null;
			this.reset();
			return 'stop';
		}
		const changed = Math.abs(weak - this.lastWeak) > 0.08 || Math.abs(strong - this.lastStrong) > 0.08;
		if (this.lastSend >= 0 && this.clock - this.lastSend < RESEND && !changed) return null;
		if (this.lastSend >= 0 && this.clock - this.lastSend < 0.034) return null; // au plus ~30 envois/s
		c.weak = weak;
		c.strong = strong;
		c.duration = PULSE_MS;
		this.lastSend = this.clock;
		this.lastWeak = weak;
		this.lastStrong = strong;
		this.on = true;
		return c;
	}
}

/** Ce qu'on utilise des actionneurs (Chrome/Edge : vibrationActuator ; Firefox : hapticActuators). */
interface Haptics {
	playEffect?(type: 'dual-rumble', p: { duration: number; startDelay: number; strongMagnitude: number; weakMagnitude: number }): Promise<unknown>;
	reset?(): Promise<unknown>;
	pulse?(value: number, duration: number): Promise<unknown>;
}
type HapticPad = Gamepad & { vibrationActuator?: Haptics | null; hapticActuators?: readonly Haptics[] };

const ignore = () => {};

/* ── Source ──────────────────────────────────────────────────────────────────── */

const COUNT = 17;
/** Directions du stick gauche converties en « appuis » pour la navigation dans le menu. */
const STICK_UP = COUNT;
const STICK_DOWN = COUNT + 1;
const STICK_LEFT = COUNT + 2;
const STICK_RIGHT = COUNT + 3;

export class GamepadSource {
	private connected = 0;
	private readonly down = new Uint8Array(COUNT + 4);
	private readonly edge = new Uint8Array(COUNT + 4);
	private haptics: Haptics | null = null;
	private readonly rumble = new RumbleLogic();
	private readonly effect = { duration: 0, startDelay: 0, strongMagnitude: 0, weakMagnitude: 0 };
	/** Un bouton (n'importe lequel) vient d'être enfoncé : geste de démarrage. */
	anyPressed = false;
	/** La manette a servi à conduire pendant cette frame (stick, gâchettes, boutons). */
	active = false;

	constructor(private readonly c: Controls) {
		addEventListener('gamepadconnected', this.onConnect);
		addEventListener('gamepaddisconnected', this.onDisconnect);
		// Une manette déjà reconnue avant le chargement du module (rechargement à chaud).
		const pads = navigator.getGamepads?.() ?? [];
		for (let i = 0; i < pads.length; i++) if (pads[i]) this.connected++;
	}

	private onConnect = () => {
		this.connected++;
	};

	private onDisconnect = () => {
		this.connected = Math.max(0, this.connected - 1);
		if (!this.connected) this.clear();
	};

	private clear(): void {
		this.down.fill(0);
		this.edge.fill(0);
		const c = this.c;
		c.padSteer = 0;
		c.padThrottle = 0;
		c.padBrake = 0;
		c.padHandbrake = false;
		c.padDpadX = 0;
		this.anyPressed = false;
		this.active = false;
		this.stopRumble();
		this.haptics = null;
	}

	/** Bouton enfoncé pendant cette frame (front montant). */
	pressed(i: number): boolean {
		return this.edge[i] === 1;
	}

	get stickUp() {
		return this.edge[STICK_UP] === 1;
	}
	get stickDown() {
		return this.edge[STICK_DOWN] === 1;
	}
	get stickLeft() {
		return this.edge[STICK_LEFT] === 1;
	}
	get stickRight() {
		return this.edge[STICK_RIGHT] === 1;
	}

	poll(): void {
		this.anyPressed = false;
		this.active = false;
		if (!this.connected || !navigator.getGamepads) return;
		const pads = navigator.getGamepads();
		let gp: Gamepad | null = null;
		for (let i = 0; i < pads.length; i++) {
			const p = pads[i];
			if (p && p.connected && (!gp || p.timestamp > gp.timestamp)) gp = p;
		}
		if (!gp) {
			this.clear();
			return;
		}
		const hp = gp as HapticPad;
		this.haptics = hp.vibrationActuator ?? hp.hapticActuators?.[0] ?? null;

		const b = gp.buttons;
		for (let i = 0; i < COUNT; i++) {
			const btn = b[i];
			const isDown = btn ? btn.pressed || btn.value > 0.5 : false;
			const was = this.down[i] === 1;
			this.edge[i] = isDown && !was ? 1 : 0;
			this.down[i] = isDown ? 1 : 0;
			if (this.edge[i]) this.anyPressed = true;
		}
		const ax = gp.axes[0] ?? 0;
		const ay = gp.axes[1] ?? 0;
		this.stick(STICK_LEFT, ax < -0.6, ax > -0.35);
		this.stick(STICK_RIGHT, ax > 0.6, ax < 0.35);
		this.stick(STICK_UP, ay < -0.6, ay > -0.35);
		this.stick(STICK_DOWN, ay > 0.6, ay < 0.35);

		const c = this.c;
		const t = PAD_TUNE;
		// Le stick va tel quel à la voiture (pas de rampe clavier) : toute la finesse est ici.
		c.padSteer = stickSteer(ax, ay, t);
		c.padThrottle = triggerCurve(b[PAD.RT]?.value ?? 0, t.triggerDead, t.triggerOuter, t.throttleExpo);
		c.padBrake = triggerCurve(b[PAD.LT]?.value ?? 0, t.triggerDead, t.triggerOuter, t.brakeExpo);
		c.padHandbrake = this.down[PAD.A] === 1;
		c.padDpadX = this.down[PAD.RIGHT] - this.down[PAD.LEFT];
		this.active =
			c.padSteer !== 0 || c.padThrottle > 0 || c.padBrake > 0 || c.padHandbrake || c.padDpadX !== 0 || this.anyPressed;
	}

	/**
	 * Vibrations, une fois par frame après `poll`. `driving` = partie lancée et pas en pause : à false,
	 * la vibration est coupée tout de suite.
	 */
	feel(dt: number, state: Readonly<CarState>, driving: boolean): void {
		const cmd = this.rumble.step(dt, state, driving && this.haptics !== null);
		if (cmd === null) return;
		if (cmd === 'stop') {
			this.stopRumble();
			return;
		}
		const h = this.haptics;
		if (!h) return;
		if (h.playEffect) {
			const e = this.effect;
			e.duration = cmd.duration;
			e.strongMagnitude = cmd.strong;
			e.weakMagnitude = cmd.weak;
			h.playEffect('dual-rumble', e).catch(ignore);
		} else if (h.pulse) h.pulse(Math.max(cmd.strong, cmd.weak), cmd.duration).catch(ignore);
	}

	stopRumble(): void {
		this.rumble.reset();
		const h = this.haptics;
		if (h?.reset) h.reset().catch(ignore);
		else if (h?.pulse) h.pulse(0, 1).catch(ignore);
	}

	/** Hystérésis du stick : appui au-delà de 0,6, relâché en deçà de 0,35. */
	private stick(i: number, on: boolean, off: boolean): void {
		const was = this.down[i] === 1;
		const now = was ? !off : on;
		this.edge[i] = now && !was ? 1 : 0;
		this.down[i] = now ? 1 : 0;
	}

	dispose(): void {
		this.stopRumble();
		removeEventListener('gamepadconnected', this.onConnect);
		removeEventListener('gamepaddisconnected', this.onDisconnect);
	}
}
