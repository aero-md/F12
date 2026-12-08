// Point d'entrée de l'interface (zone « cockpit ») : main.ts importe `createUi`.
// Assemble les entrées (clavier, manette, tactile), l'écran d'accueil, le HUD et le menu pause.
// La pause est interne à l'UI : main.ts l'apprend par hooks.onPauseChange.
import './ui.css';
import { settings, type Settings } from '../core/settings';
import type { CreateUi, InputAction, Ui } from '../core/types';
import { isFormField } from './dom';
import { GamepadSource, PAD } from './gamepad';
import { createHud } from './hud';
import { Controls, DRIVE_CODES } from './input';
import { slideAngle } from './steering';
import { createMenu } from './menu';
import { createSplash } from './splash';
import { S } from './strings';
import { createTouch } from './touch';

/** Touches qui ne valent pas « démarrer » (modificateurs, fonctions, navigation du navigateur). */
const NOT_A_START = /^(Shift|Control|Alt|Meta|OS|Tab|CapsLock|NumLock|ScrollLock|ContextMenu|F\d{1,2}|Fn.*)/;

/** Délai sans bouger la souris avant de masquer le curseur pendant la conduite, s. */
const CURSOR_IDLE = 2.5;

export const createUi: CreateUi = (root, hooks) => {
	const el = document.createElement('div');
	el.className = 'nr-root';
	root.append(el);

	// Bandeau « work in progress » : toujours visible (accueil, conduite, pause), jamais cliquable.
	const wip = document.createElement('div');
	wip.className = 'nr-wip';
	wip.textContent = S.wip;
	el.append(wip);

	const params = new URLSearchParams(location.search);
	const controls = new Controls();
	const pad = new GamepadSource(controls);

	let started = false;
	let paused = false;
	let touchMode = matchMedia('(pointer: coarse)').matches;
	let padNav = false;
	let cursorIdle = 0;
	let cursorHidden = false;
	let seed = -1;

	const pushAction = (a: InputAction) => {
		if (started && !paused) controls.push(a);
	};

	const shield = document.createElement('div');
	shield.className = 'nr-cursor-shield';
	shield.hidden = true;
	const hud = createHud(el, params.has('fps'));
	const touch = createTouch(el, controls, { pause: () => setPaused(true), action: pushAction });
	const splash = createSplash(el, start);
	const menu = createMenu(el, {
		resume: () => setPaused(false),
		newRoad: () => {
			hooks.onNewRoad();
			setPaused(false);
		},
		resetCar: () => {
			setPaused(false);
			controls.push('resetCar');
		},
	});
	el.prepend(shield);

	function applySettings(s: Readonly<Settings>) {
		el.classList.toggle('nr-hud-off', !s.hud);
	}
	applySettings(settings.get());
	const unsubscribe = settings.subscribe((next) => applySettings(next));

	function setTouchMode(on: boolean) {
		if (on === touchMode) return;
		touchMode = on;
		el.classList.toggle('nr-touchmode', on);
		controls.release();
		touch.release();
	}
	el.classList.toggle('nr-touchmode', touchMode);

	function setPadNav(on: boolean) {
		if (on === padNav) return;
		padNav = on;
		el.classList.toggle('nr-padnav', on);
	}

	function start() {
		if (started) return;
		started = true;
		el.classList.add('nr-started');
		splash.hide();
		hooks.onStart();
	}

	function setPaused(p: boolean) {
		if (!started || p === paused) return;
		paused = p;
		el.classList.toggle('nr-paused', p);
		controls.release();
		touch.release();
		if (p) {
			showCursor();
			menu.open();
		} else {
			menu.close();
			controls.resetRamps();
		}
		hooks.onPauseChange(p);
	}

	function showCursor() {
		cursorIdle = 0;
		if (cursorHidden) {
			cursorHidden = false;
			shield.hidden = true;
		}
	}

	/* ── Clavier ── */
	const onKeyDown = (e: KeyboardEvent) => {
		if (e.ctrlKey || e.metaKey || e.altKey) return;
		const code = e.code;
		if (!started) {
			if (NOT_A_START.test(e.key) || NOT_A_START.test(code)) return;
			if ((e.target as HTMLElement | null)?.closest?.('a')) return;
			setTouchMode(false);
			start();
			if (DRIVE_CODES.has(code)) {
				controls.keys.add(code);
				e.preventDefault();
			}
			return;
		}
		if (code === 'Escape' || code === 'KeyP') {
			if (!e.repeat) setPaused(!paused);
			e.preventDefault();
			return;
		}
		if (paused) return;
		if (isFormField(e.target)) return;
		if (DRIVE_CODES.has(code)) {
			e.preventDefault();
			setTouchMode(false);
			controls.keys.add(code);
		}
		if (e.repeat) return;
		if (code === 'KeyH') pushAction('toggleHighBeam');
		else if (code === 'KeyC') pushAction('toggleCamera');
		else if (code === 'KeyR') pushAction('resetCar');
	};
	const onKeyUp = (e: KeyboardEvent) => {
		controls.keys.delete(e.code);
	};
	const onBlur = () => {
		controls.release();
		touch.release();
	};
	const onVisibility = () => {
		if (document.hidden) {
			controls.release();
			touch.release();
			setPaused(true);
		}
	};

	/* ── Souris / tactile : mode d'affichage et curseur ── */
	const onPointerDown = (e: PointerEvent) => {
		setPadNav(false);
		if (e.pointerType === 'touch') setTouchMode(true);
		else if (e.pointerType === 'mouse') setTouchMode(false);
	};
	const onMouseMove = (e: MouseEvent) => {
		if (e.movementX === 0 && e.movementY === 0) return;
		setPadNav(false);
		showCursor();
	};

	addEventListener('keydown', onKeyDown);
	addEventListener('keyup', onKeyUp);
	addEventListener('blur', onBlur);
	addEventListener('pointerdown', onPointerDown, { capture: true });
	addEventListener('mousemove', onMouseMove, { passive: true });
	document.addEventListener('visibilitychange', onVisibility);

	/* ── Manette : interrogée à chaque frame ── */
	function pollPad() {
		pad.poll();
		if (pad.active) setTouchMode(false);
		if (!started) {
			if (pad.anyPressed) start();
			return;
		}
		if (pad.pressed(PAD.START)) {
			setPadNav(true);
			setPaused(!paused);
			return;
		}
		if (paused) {
			const nav = pad.pressed(PAD.UP) || pad.stickUp ? 'up'
				: pad.pressed(PAD.DOWN) || pad.stickDown ? 'down'
				: pad.pressed(PAD.LEFT) || pad.stickLeft ? 'left'
				: pad.pressed(PAD.RIGHT) || pad.stickRight ? 'right'
				: null;
			if (nav) {
				setPadNav(true);
				menu.nav(nav);
			} else if (pad.pressed(PAD.A)) {
				setPadNav(true);
				menu.activate();
			} else if (pad.pressed(PAD.B)) setPaused(false);
			return;
		}
		if (pad.pressed(PAD.Y)) pushAction('toggleHighBeam');
		if (pad.pressed(PAD.B) || pad.pressed(PAD.BACK)) pushAction('toggleCamera');
		if (pad.pressed(PAD.X)) pushAction('resetCar');
	}

	const ui: Ui = {
		input: controls,
		get started() {
			return started;
		},
		get paused() {
			return paused;
		},
		update(dt, state, specs, info) {
			pollPad();
			pad.feel(dt, state, started && !paused);
			controls.speed = state.speed;
			controls.slide = slideAngle(state.velocity, state.forward);
			if (info.seed !== seed) {
				seed = info.seed;
				menu.setSeed(seed);
			}
			if (started && settings.get().hud) hud.update(dt, state, specs, info, settings.get().units);
			if (touchMode && started && !paused) touch.update();

			if (started && !paused && !touchMode && !cursorHidden) {
				cursorIdle += dt;
				if (cursorIdle > CURSOR_IDLE) {
					cursorHidden = true;
					shield.hidden = false;
				}
			}
		},
		dispose() {
			removeEventListener('keydown', onKeyDown);
			removeEventListener('keyup', onKeyUp);
			removeEventListener('blur', onBlur);
			removeEventListener('pointerdown', onPointerDown, { capture: true });
			removeEventListener('mousemove', onMouseMove);
			document.removeEventListener('visibilitychange', onVisibility);
			unsubscribe();
			pad.dispose();
			menu.dispose();
			splash.dispose();
			touch.dispose();
			el.remove();
		},
	};
	return ui;
};
