// Petites aides DOM de l'interface.

export function h<K extends keyof HTMLElementTagNameMap>(
	tag: K,
	className?: string,
	text?: string,
): HTMLElementTagNameMap[K] {
	const e = document.createElement(tag);
	if (className) e.className = className;
	if (text !== undefined) e.textContent = text;
	return e;
}

/** Élément obligatoire dans un fragment construit par nos soins. */
export function q<T extends HTMLElement = HTMLElement>(root: ParentNode, selector: string): T {
	const e = root.querySelector<T>(selector);
	if (!e) throw new Error(`[nightroad/ui] élément introuvable : ${selector}`);
	return e;
}

/** Liste « touches → action » pour l'aide des commandes. */
export function helpList(rows: readonly (readonly [string, string])[], className: string): HTMLDListElement {
	const dl = h('dl', className);
	for (const [keys, label] of rows) {
		const row = h('div', 'nr-help-row');
		const dt = h('dt');
		for (const part of keys.split(' · ')) {
			if (dt.childNodes.length) dt.append(h('span', 'nr-help-sep', '·'));
			dt.append(h('kbd', undefined, part));
		}
		row.append(dt, h('dd', undefined, label));
		dl.append(row);
	}
	return dl;
}

export function isFormField(t: EventTarget | null): boolean {
	return t instanceof HTMLInputElement || t instanceof HTMLTextAreaElement || t instanceof HTMLSelectElement;
}

/** Petites icônes en SVG inline (pas d'emoji : rendu variable selon les mobiles). */
export const ICONS = {
	pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5v14M16 5v14"/></svg>',
	beam: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 6c-4 0-6 2.7-6 6s2 6 6 6c1.5 0 2-1 2-6s-.5-6-2-6Z"/><path d="M15 7h6M15 10h6M15 14h6M15 17h6"/></svg>',
	camera: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-2h6l2 2h3v11H4Z"/><circle cx="12" cy="13" r="3.2"/></svg>',
	reset: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12a7 7 0 1 0 2.1-5"/><path d="M5 4v4h4"/></svg>',
} as const;
