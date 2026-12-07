// Manette (Gamepad API, disposition « standard »). Interrogée une fois par frame depuis ui.update.
import type { Controls } from './input';
import { shapeAxis, shapeTrigger } from './steering';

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
		c.padSteer = shapeAxis(ax);
		c.padThrottle = shapeTrigger(b[PAD.RT]?.value ?? 0);
		c.padBrake = shapeTrigger(b[PAD.LT]?.value ?? 0);
		c.padHandbrake = this.down[PAD.A] === 1;
		c.padDpadX = this.down[PAD.RIGHT] - this.down[PAD.LEFT];
		this.active =
			c.padSteer !== 0 || c.padThrottle > 0 || c.padBrake > 0 || c.padHandbrake || c.padDpadX !== 0 || this.anyPressed;
	}

	/** Hystérésis du stick : appui au-delà de 0,6, relâché en deçà de 0,35. */
	private stick(i: number, on: boolean, off: boolean): void {
		const was = this.down[i] === 1;
		const now = was ? !off : on;
		this.edge[i] = now && !was ? 1 : 0;
		this.down[i] = now ? 1 : 0;
	}

	dispose(): void {
		removeEventListener('gamepadconnected', this.onConnect);
		removeEventListener('gamepaddisconnected', this.onDisconnect);
	}
}
