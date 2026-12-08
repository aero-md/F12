// HUD discret : vitesse, rapport, compte-tours fin (zone VTEC si le moteur en a une, rupteur),
// distance parcourue. Les specs sont relues à chaque frame : changer de voiture en pleine partie
// fait glisser l'échelle et les zones du compte-tours vers leurs nouvelles valeurs, sans saut.
// Le DOM n'est touché que quand la valeur affichée change.
import type { CarSpecs, CarState, HudInfo } from '../core/types';
import { h, q } from './dom';
import { distanceKey, formatDistance, gearLabel, speedUnit, speedValue, tachMax, type Units } from './format';
import { approachSnap } from './steering';
import { S } from './strings';

export interface Hud {
	readonly el: HTMLElement;
	update(dt: number, state: Readonly<CarState>, specs: Readonly<CarSpecs>, info: HudInfo, units: Units): void;
}

const TACH_STEPS = 400;
const TICK_STEP = 500;
/** Vitesse de glissement de l'échelle du compte-tours (1/s). */
const SCALE_RATE = 9;

export function createHud(root: HTMLElement, showFps: boolean): Hud {
	const el = h('div', 'nr-hud');
	el.setAttribute('aria-hidden', 'true');
	el.innerHTML = `
		<div class="nr-hud-main">
			<div class="nr-speed"><span class="nr-speed-v">0</span><span class="nr-speed-u"></span></div>
			<div class="nr-gear">N</div>
		</div>
		<div class="nr-tach">
			<div class="nr-tach-zone nr-tach-vtec"></div>
			<div class="nr-tach-zone nr-tach-red"></div>
			<div class="nr-tach-ticks"></div>
			<div class="nr-tach-bar"><div class="nr-tach-fill"></div></div>
			<div class="nr-tach-wrap"><div class="nr-tach-needle"></div></div>
		</div>
		<div class="nr-hud-foot">
			<span class="nr-vtec">${S.vtec}</span>
			<span class="nr-fps"></span>
			<span class="nr-odo">0 ${S.unitM}</span>
		</div>`;
	root.append(el);

	const speedV = q(el, '.nr-speed-v');
	const speedU = q(el, '.nr-speed-u');
	const gearEl = q(el, '.nr-gear');
	const fill = q(el, '.nr-tach-fill');
	const needle = q(el, '.nr-tach-wrap');
	const zoneVtec = q(el, '.nr-tach-vtec');
	const zoneRed = q(el, '.nr-tach-red');
	const tickBox = q(el, '.nr-tach-ticks');
	const odo = q(el, '.nr-odo');
	const fpsEl = q(el, '.nr-fps');
	if (!showFps) fpsEl.remove();
	const ticks: HTMLElement[] = [];

	let lastSpeed = -1;
	let lastUnits: Units | '' = '';
	let lastGear = NaN;
	let lastTach = -1;
	let lastOdo = NaN;
	let lastFps = -1;
	let inVtec = false;
	let atLimit = false;

	/* Specs vues à la frame précédente (détection de changement), cibles et valeurs affichées. */
	let specRed = NaN;
	let specVtec: number | null | undefined = undefined;
	let tMax = NaN;
	let tRed = NaN;
	let tVtec = NaN;
	let max = NaN;
	let red = NaN;
	let vtecAt = NaN;

	const pct = (rpm: number) => `${((rpm / max) * 100).toFixed(3)}%`;

	function layout() {
		if (vtecAt > 0) {
			zoneVtec.style.left = pct(vtecAt);
			zoneVtec.style.width = pct(Math.max(0, red - vtecAt));
		}
		zoneRed.style.left = pct(red);
		zoneRed.style.width = pct(Math.max(0, max - red));
		// Graduations tous les 500 tr/min jusqu'à la plus grande des deux échelles (départ, arrivée).
		const count = Math.floor(Math.max(max, tMax) / TICK_STEP) + 1;
		while (ticks.length < count) {
			const t = h('i', (ticks.length * TICK_STEP) % 1000 === 0 ? 'nr-major' : undefined);
			tickBox.append(t);
			ticks.push(t);
		}
		for (let i = 0; i < ticks.length; i++) {
			const rpm = i * TICK_STEP;
			const visible = rpm <= max + 1;
			ticks[i].hidden = !visible;
			if (visible) ticks[i].style.left = pct(rpm);
		}
		lastTach = -1;
	}

	return {
		el,
		update(dt, s, specs, info, units) {
			/* Specs : relues à chaque frame, elles changent avec la voiture. */
			if (specs.redlineRpm !== specRed || specs.vtecRpm !== specVtec) {
				const first = Number.isNaN(specRed);
				specRed = specs.redlineRpm;
				specVtec = specs.vtecRpm;
				tMax = tachMax(specRed);
				tRed = specRed;
				const hasVtec = specVtec !== null;
				// Sans VTEC, la zone garde sa place le temps de s'effacer (transition CSS).
				if (hasVtec) {
					tVtec = specVtec as number;
					if (!(vtecAt > 0)) vtecAt = tVtec;
				}
				el.classList.toggle('nr-no-vtec', !hasVtec);
				if (first) {
					max = tMax;
					red = tRed;
					vtecAt = hasVtec ? tVtec : NaN;
				}
				layout();
			}
			if (max !== tMax || red !== tRed || (specVtec !== null && vtecAt !== tVtec)) {
				max = approachSnap(max, tMax, SCALE_RATE, dt, 2);
				red = approachSnap(red, tRed, SCALE_RATE, dt, 2);
				if (specVtec !== null) vtecAt = approachSnap(vtecAt, tVtec, SCALE_RATE, dt, 2);
				layout();
			}

			const v = speedValue(s.speed, units);
			if (v !== lastSpeed) {
				lastSpeed = v;
				speedV.textContent = String(v);
			}
			if (units !== lastUnits) {
				lastUnits = units;
				speedU.textContent = speedUnit(units);
				lastOdo = NaN;
			}
			if (s.gear !== lastGear) {
				lastGear = s.gear;
				gearEl.textContent = gearLabel(s.gear);
				el.classList.toggle('nr-reverse', s.gear < 0);
			}

			const r = Math.min(1, Math.max(0, s.rpm / max));
			const t = Math.round(r * TACH_STEPS);
			if (t !== lastTach) {
				lastTach = t;
				fill.style.transform = `scaleX(${(t / TACH_STEPS).toFixed(4)})`;
				needle.style.transform = `translateX(${(t / TACH_STEPS) * 100}%)`;
			}
			const vtec = specs.vtecRpm !== null && s.rpm >= specs.vtecRpm;
			if (vtec !== inVtec) {
				inVtec = vtec;
				el.classList.toggle('nr-in-vtec', vtec);
			}
			const limit = s.rpm >= specs.redlineRpm - 60;
			if (limit !== atLimit) {
				atLimit = limit;
				el.classList.toggle('nr-at-limit', limit);
			}

			const dk = distanceKey(info.odometer, units);
			if (dk !== lastOdo) {
				lastOdo = dk;
				odo.textContent = formatDistance(info.odometer, units);
			}
			if (showFps && info.fps !== lastFps) {
				lastFps = info.fps;
				fpsEl.textContent = `${info.fps} ${S.fps}`;
			}
		},
	};
}
