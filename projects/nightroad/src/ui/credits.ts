// Choix de la voiture et crédits des modèles 3D (CC BY : titre, auteur, source, licence, modifications).
// Tout vient de core/cars.ts : rien n'est recopié en dur ici.
import type { CarModelInfo } from '../core/cars';
import type { CarModelId } from '../core/types';
import { h } from './dom';
import { S } from './strings';

export interface CreditEntry {
	id: CarModelId;
	title: string;
	author: string;
	/** null si l'adresse n'est pas un lien http(s) valide. */
	href: string | null;
	license: string;
	licenseHref: string | null;
	changes: string;
}

/** N'accepte que des liens http(s) absolus. */
export function safeHref(url: string): string | null {
	try {
		const u = new URL(url);
		return u.protocol === 'https:' || u.protocol === 'http:' ? u.toString() : null;
	} catch {
		return null;
	}
}

export function creditEntries(models: readonly CarModelInfo[]): CreditEntry[] {
	return models.map((m) => ({
		id: m.id,
		title: m.credit.title,
		author: m.credit.author,
		href: safeHref(m.credit.url),
		license: m.credit.license,
		licenseHref: safeHref(m.credit.licenseUrl),
		changes: m.credit.changes,
	}));
}

/** Options du sélecteur de voiture : [id, libellé]. */
export function carOptions(models: readonly CarModelInfo[]): [CarModelId, string][] {
	return models.map((m) => [m.id, m.label]);
}

function link(text: string, href: string | null, className?: string): HTMLElement {
	if (!href) return h('span', className, text);
	const a = h('a', className, text);
	a.href = href;
	// Nouvel onglet : on ne quitte pas la partie en cours.
	a.target = '_blank';
	a.rel = 'noopener noreferrer';
	return a;
}

/** Liste des crédits, construite en DOM (textContent) : aucune donnée injectée comme HTML. */
export function creditsList(models: readonly CarModelInfo[]): HTMLElement {
	const ul = h('ul', 'nr-credits');
	for (const c of creditEntries(models)) {
		const li = h('li', 'nr-credit');
		const head = h('p', 'nr-credit-head');
		head.append(link(c.title, c.href, 'nr-credit-title'), ` ${S.creditBy} `, h('span', 'nr-credit-author', c.author));
		const lic = h('p', 'nr-credit-meta');
		lic.append(`${S.creditLicense} `, link(c.license, c.licenseHref));
		const changes = h('p', 'nr-credit-meta', `${S.creditChanges} ${c.changes}`);
		li.append(head, lic, changes);
		ul.append(li);
	}
	return ul;
}

/** Sélecteur de voiture : une pile de boutons (clavier, souris, manette comme les autres réglages). */
export function carPicker(models: readonly CarModelInfo[]): HTMLElement {
	const field = h('div', 'nr-field nr-field-car');
	const label = h('span', 'nr-label', S.car);
	label.id = 'nr-l-car';
	const group = h('div', 'nr-seg nr-seg-stack');
	group.setAttribute('role', 'group');
	group.setAttribute('aria-labelledby', 'nr-l-car');
	group.dataset.setting = 'car';
	for (const [id, text] of carOptions(models)) {
		const b = h('button', 'nr-seg-btn', text);
		b.type = 'button';
		b.dataset.value = id;
		b.setAttribute('aria-pressed', 'false');
		group.append(b);
	}
	field.append(label, group);
	return field;
}
