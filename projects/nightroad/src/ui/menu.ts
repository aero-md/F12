// Menu pause : reprendre, nouvelle route, replacer, réglages (via settings.set), graine, ← F12.
import { CAR_MODELS } from '../core/cars';
import { settings, type Settings } from '../core/settings';
import { carPicker, creditsList } from './credits';
import { h, helpList, q } from './dom';
import { shareUrl } from './format';
import { keyHelpList } from './splash';
import { PAD_HELP, REVERSE_HINT, S, TOUCH_HELP } from './strings';

export interface MenuHooks {
	resume(): void;
	newRoad(): void;
	resetCar(): void;
}

export interface Menu {
	readonly el: HTMLElement;
	open(): void;
	close(): void;
	setSeed(seed: number): void;
	/** Navigation à la manette. */
	nav(dir: 'up' | 'down' | 'left' | 'right'): void;
	activate(): void;
	dispose(): void;
}

type SegKey = 'car' | 'quality' | 'units' | 'camera' | 'speedFx' | 'hud';

function seg(key: SegKey, label: string, options: readonly (readonly [string, string])[]): string {
	const buttons = options
		.map(([v, text]) => `<button type="button" class="nr-seg-btn" data-value="${v}" aria-pressed="false">${text}</button>`)
		.join('');
	return `<div class="nr-field"><span class="nr-label" id="nr-l-${key}">${label}</span>
		<div class="nr-seg" role="group" aria-labelledby="nr-l-${key}" data-setting="${key}">${buttons}</div></div>`;
}

export function createMenu(root: HTMLElement, hooks: MenuHooks): Menu {
	const el = h('div', 'nr-menu');
	el.hidden = true;
	el.setAttribute('role', 'dialog');
	el.setAttribute('aria-modal', 'true');
	el.setAttribute('aria-labelledby', 'nr-menu-title');
	const canFullscreen = !!document.fullscreenEnabled;
	el.innerHTML = `
		<div class="nr-panel" tabindex="-1">
			<header class="nr-panel-head">
				<h2 id="nr-menu-title">${S.pause}</h2>
				<a class="nr-home" href="/" aria-label="${S.homeLabel}">${S.home}</a>
			</header>
			<div class="nr-panel-body">
				<div class="nr-col">
					<nav class="nr-actions">
						<button type="button" class="nr-btn nr-btn-main" data-act="resume">${S.resume}</button>
						<button type="button" class="nr-btn" data-act="newroad">${S.newRoad}</button>
						<button type="button" class="nr-btn" data-act="reset">${S.resetCar}</button>
						${canFullscreen ? `<button type="button" class="nr-btn" data-act="fullscreen">${S.fullscreen}</button>` : ''}
					</nav>
					<div class="nr-share">
						<span class="nr-label">${S.seed}</span>
						<code class="nr-seed-v">—</code>
						<button type="button" class="nr-btn nr-btn-small" data-act="copy">${S.copyLink}</button>
						<p class="nr-share-hint">${S.shareHint}</p>
					</div>
				</div>
				<div class="nr-col">
					<section class="nr-settings" aria-label="${S.settings}">
						<h3>${S.settings}</h3>
						<div data-slot="car"></div>
						${seg('quality', S.quality, [
							['low', S.qualityLow],
							['medium', S.qualityMedium],
							['high', S.qualityHigh],
						])}
						<div class="nr-field">
							<label class="nr-label" for="nr-volume">${S.volume}</label>
							<div class="nr-volume">
								<input id="nr-volume" type="range" min="0" max="100" step="5">
								<output class="nr-volume-v" for="nr-volume">80</output>
								<button type="button" class="nr-seg-btn nr-mute" aria-pressed="false">${S.mute}</button>
							</div>
						</div>
						${seg('units', S.units, [
							['kmh', S.unitKmh],
							['mph', S.unitMph],
						])}
						${seg('camera', S.camera, [
							['chase', S.cameraChase],
							['bumper', S.cameraBumper],
						])}
						${seg('speedFx', S.speedFx, [
								['1', S.speedFxOn],
								['0', S.speedFxOff],
							])}
							${seg('hud', S.hud, [
							['1', S.hudOn],
							['0', S.hudOff],
						])}
					</section>
					<details class="nr-help-box">
						<summary>${S.controls}</summary>
						<div class="nr-only-keys" data-slot="keys"></div>
						<div class="nr-only-keys" data-slot="pad"></div>
						<div class="nr-only-touch" data-slot="touch"></div>
						<p class="nr-help-note">${REVERSE_HINT}</p>
					</details>
					<details class="nr-help-box nr-credits-box">
						<summary>${S.credits}</summary>
						<p class="nr-credits-intro">${S.creditsIntro}</p>
						<div data-slot="credits"></div>
					</details>
				</div>
			</div>
		</div>`;
	q(el, '[data-slot="keys"]').replaceWith(keyHelpList());
	q(el, '[data-slot="pad"]').replaceWith(helpList(PAD_HELP, 'nr-help'));
	q(el, '[data-slot="touch"]').replaceWith(helpList(TOUCH_HELP, 'nr-help'));
	q(el, '[data-slot="car"]').replaceWith(carPicker(CAR_MODELS));
	q(el, '[data-slot="credits"]').replaceWith(creditsList(CAR_MODELS));
	root.append(el);

	const panel = q(el, '.nr-panel');
	const seedEl = q(el, '.nr-seed-v');
	const copyBtn = q<HTMLButtonElement>(el, '[data-act="copy"]');
	const volume = q<HTMLInputElement>(el, '#nr-volume');
	const volumeV = q(el, '.nr-volume-v');
	const muteBtn = q(el, '.nr-mute');
	const fsBtn = el.querySelector<HTMLButtonElement>('[data-act="fullscreen"]');
	let seed = 0;
	let copyTimer = 0;

	function sync(s: Readonly<Settings>) {
		const values: Record<SegKey, string> = {
			car: s.car,
			quality: s.quality,
			units: s.units,
			camera: s.camera,
			speedFx: s.speedFx ? '1' : '0',
			hud: s.hud ? '1' : '0',
		};
		el.querySelectorAll<HTMLElement>('[data-setting]').forEach((group) => {
			const v = values[group.dataset.setting as SegKey];
			group.querySelectorAll<HTMLElement>('[data-value]').forEach((b) => {
				b.setAttribute('aria-pressed', String(b.dataset.value === v));
			});
		});
		const vol = Math.round(s.volume * 100);
		if (document.activeElement !== volume) volume.value = String(vol);
		volumeV.textContent = String(vol);
		muteBtn.setAttribute('aria-pressed', String(s.muted));
		el.classList.toggle('nr-muted', s.muted);
	}
	sync(settings.get());
	const unsubscribe = settings.subscribe((next) => sync(next));

	function onFullscreenChange() {
		if (fsBtn) fsBtn.textContent = document.fullscreenElement ? S.exitFullscreen : S.fullscreen;
	}
	document.addEventListener('fullscreenchange', onFullscreenChange);

	function copyLink() {
		const url = shareUrl(location.href, seed);
		const done = (ok: boolean) => {
			copyBtn.textContent = ok ? S.copied : S.copyFailed;
			clearTimeout(copyTimer);
			copyTimer = window.setTimeout(() => (copyBtn.textContent = S.copyLink), 1800);
		};
		if (navigator.clipboard?.writeText) navigator.clipboard.writeText(url).then(() => done(true), () => done(false));
		else done(false);
	}

	el.addEventListener('click', (e) => {
		const t = e.target as HTMLElement;
		const act = t.closest<HTMLElement>('[data-act]')?.dataset.act;
		if (act === 'resume') hooks.resume();
		else if (act === 'newroad') hooks.newRoad();
		else if (act === 'reset') hooks.resetCar();
		else if (act === 'copy') copyLink();
		else if (act === 'fullscreen') {
			if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
			else document.documentElement.requestFullscreen({ navigationUI: 'hide' }).catch(() => {});
		} else if (t.closest('.nr-mute')) settings.set({ muted: !settings.get().muted });
		else {
			const b = t.closest<HTMLElement>('[data-value]');
			const key = b?.closest<HTMLElement>('[data-setting]')?.dataset.setting as SegKey | undefined;
			if (!b || !key) return;
			const v = b.dataset.value!;
			if (key === 'hud') settings.set({ hud: v === '1' });
			if (key === 'speedFx') settings.set({ speedFx: v === '1' });
			else settings.set({ [key]: v } as Partial<Settings>);
		}
	});
	volume.addEventListener('input', () => {
		const v = Number(volume.value) / 100;
		settings.set(v > 0 && settings.get().muted ? { volume: v, muted: false } : { volume: v });
	});
	// Clic hors du panneau : reprendre.
	el.addEventListener('pointerdown', (e) => {
		if (e.target === el) hooks.resume();
	});

	function focusables(): HTMLElement[] {
		return Array.from(panel.querySelectorAll<HTMLElement>('button, a[href], input, summary')).filter(
			(x) => x.offsetParent !== null,
		);
	}

	return {
		el,
		open() {
			el.hidden = false;
			panel.scrollTop = 0;
			panel.focus({ preventScroll: true });
		},
		close() {
			el.hidden = true;
			if (el.contains(document.activeElement)) (document.activeElement as HTMLElement).blur();
		},
		setSeed(s) {
			seed = s >>> 0;
			seedEl.textContent = String(seed);
		},
		nav(dir) {
			const list = focusables();
			if (!list.length) return;
			const active = document.activeElement as HTMLElement | null;
			const i = active ? list.indexOf(active) : -1;
			if (dir === 'up' || dir === 'down') {
				// Premier appui : « Reprendre », pas le lien « ← F12 » qui le précède dans le DOM.
				const start = Math.max(0, list.findIndex((x) => x.dataset.act === 'resume'));
				const next = i < 0 ? start : (i + (dir === 'down' ? 1 : -1) + list.length) % list.length;
				list[next].focus();
				list[next].scrollIntoView({ block: 'nearest' });
				return;
			}
			if (!active) return;
			const delta = dir === 'right' ? 1 : -1;
			if (active === volume) {
				if (delta > 0) volume.stepUp();
				else volume.stepDown();
				volume.dispatchEvent(new Event('input', { bubbles: true }));
				return;
			}
			const group = active.closest<HTMLElement>('[data-setting]');
			if (group) {
				const opts = Array.from(group.querySelectorAll<HTMLElement>('[data-value]'));
				const j = opts.indexOf(active);
				const next = opts[Math.min(opts.length - 1, Math.max(0, j + delta))];
				next.focus();
				next.click();
			}
		},
		activate() {
			const a = document.activeElement as HTMLElement | null;
			if (a && panel.contains(a) && a !== panel) a.click();
			else hooks.resume();
		},
		dispose() {
			unsubscribe();
			clearTimeout(copyTimer);
			document.removeEventListener('fullscreenchange', onFullscreenChange);
			el.remove();
		},
	};
}
