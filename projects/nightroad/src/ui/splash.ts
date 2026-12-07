// Écran d'accueil, par-dessus la scène qui tourne déjà derrière.
import { h, helpList, q } from './dom';
import { KEY_HELP, PAD_HELP, REVERSE_HINT, S, TOUCH_HELP } from './strings';

export interface Splash {
	readonly el: HTMLElement;
	hide(): void;
	dispose(): void;
}

let driveLabel: Promise<string> | null = null;

/** Libellé des touches de conduite selon la disposition du clavier (API Keyboard, Chromium). */
export function driveKeysLabel(): Promise<string> {
	return (driveLabel ??= resolveDriveKeys());
}

async function resolveDriveKeys(): Promise<string> {
	type LayoutMap = { get(code: string): string | undefined };
	const kb = (navigator as Navigator & { keyboard?: { getLayoutMap?: () => Promise<LayoutMap> } }).keyboard;
	try {
		const map = await kb?.getLayoutMap?.();
		if (map) {
			const keys = ['KeyW', 'KeyA', 'KeyS', 'KeyD'].map((c) => map.get(c)?.toUpperCase() ?? '');
			if (keys.every((k) => /^[A-Z]$/.test(k))) return keys.join('');
		}
	} catch {
		/* API absente ou refusée : libellé générique */
	}
	return 'ZQSD · WASD';
}

/** Liste d'aide clavier, avec les lettres de conduite de la disposition réelle. */
export function keyHelpList(): HTMLDListElement {
	const dl = helpList(KEY_HELP, 'nr-help');
	fillKeyHelp(dl, 'ZQSD · WASD');
	driveKeysLabel().then((label) => fillKeyHelp(dl, label));
	return dl;
}

function fillKeyHelp(dl: HTMLElement, drive: string): void {
	const first = dl.querySelector('dt');
	if (!first) return;
	first.textContent = '';
	for (const part of `${drive} · ↑ ← ↓ →`.split(' · ')) {
		if (first.childNodes.length) first.append(h('span', 'nr-help-sep', '·'));
		first.append(h('kbd', undefined, part));
	}
}

export function createSplash(root: HTMLElement, onStart: () => void): Splash {
	const el = h('div', 'nr-splash');
	el.innerHTML = `
		<a class="nr-home" href="/" aria-label="${S.homeLabel}">${S.home}</a>
		<div class="nr-splash-center">
			<h1 class="nr-title">${S.title}</h1>
			<p class="nr-tagline">${S.tagline}</p>
			<p class="nr-prompt">
				<span class="nr-only-keys">${S.startKeys}</span>
				<span class="nr-only-touch">${S.startTouch}</span>
				<span class="nr-prompt-pad nr-only-keys">${S.startPad}</span>
			</p>
		</div>
		<div class="nr-splash-help">
			<section class="nr-only-keys"><h2>${S.keyboard}</h2><div data-slot="keys"></div></section>
			<section class="nr-only-keys"><h2>${S.gamepad}</h2><div data-slot="pad"></div></section>
			<section class="nr-only-touch"><h2>${S.touch}</h2><div data-slot="touch"></div></section>
			<p class="nr-help-note nr-only-keys">${REVERSE_HINT}</p>
		</div>`;
	q(el, '[data-slot="keys"]').replaceWith(keyHelpList());
	q(el, '[data-slot="pad"]').replaceWith(helpList(PAD_HELP, 'nr-help'));
	q(el, '[data-slot="touch"]').replaceWith(helpList(TOUCH_HELP, 'nr-help'));
	root.append(el);

	// click (et non pointerdown) : sur mobile, seul le relâché du doigt vaut geste pour l'audio.
	const onClick = (e: MouseEvent) => {
		if ((e.target as HTMLElement).closest('a')) return;
		onStart();
	};
	el.addEventListener('click', onClick);

	return {
		el,
		hide() {
			el.classList.add('nr-gone');
			el.setAttribute('aria-hidden', 'true');
			el.addEventListener('transitionend', () => (el.hidden = true), { once: true });
			// Repli si la transition ne se déclenche pas (onglet masqué, reduced motion).
			setTimeout(() => (el.hidden = true), 900);
		},
		dispose() {
			el.removeEventListener('click', onClick);
			el.remove();
		},
	};
}
