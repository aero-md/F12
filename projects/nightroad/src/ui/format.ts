// Formatage des valeurs du HUD. Logique pure, testée dans tests/cockpit.
import { S } from './strings';

export type Units = 'kmh' | 'mph';

const MS_TO_KMH = 3.6;
const MS_TO_MPH = 2.2369363;
const M_PER_MILE = 1609.344;

/** Vitesse affichée (entier, toujours positive : la marche arrière se lit sur le rapport). */
export function speedValue(ms: number, units: Units): number {
	return Math.round(Math.abs(ms) * (units === 'mph' ? MS_TO_MPH : MS_TO_KMH));
}

export function speedUnit(units: Units): string {
	return units === 'mph' ? S.unitMph : S.unitKmh;
}

/** -1 = R, 0 = N, sinon le numéro du rapport. */
export function gearLabel(gear: number): string {
	if (gear < 0) return 'R';
	if (gear === 0) return 'N';
	return String(Math.round(gear));
}

/** Virgule décimale à la française. */
function decimal(v: number, digits: number): string {
	return v.toFixed(digits).replace('.', ',');
}

/**
 * Clé de quantification de la distance : le texte ne change que si la clé change, ce qui évite de
 * reconstruire une chaîne à chaque frame.
 */
export function distanceKey(m: number, units: Units): number {
	const d = Math.max(0, m);
	if (units === 'mph') {
		const tenths = Math.floor(d / (M_PER_MILE / 10));
		return tenths < 1000 ? tenths : Math.floor(tenths / 10) * 10;
	}
	if (d < 1000) return -1 - Math.floor(d / 10);
	if (d < 100_000) return Math.floor(d / 100);
	return Math.floor(d / 1000) * 10;
}

/** « 640 m », « 12,4 km », « 132 km », « 7,7 mi ». */
export function formatDistance(m: number, units: Units): string {
	const d = Math.max(0, m);
	if (units === 'mph') {
		const mi = Math.floor(d / (M_PER_MILE / 10)) / 10;
		return `${mi < 100 ? decimal(mi, 1) : Math.floor(mi)} ${S.unitMi}`;
	}
	if (d < 1000) return `${Math.floor(d / 10) * 10} ${S.unitM}`;
	if (d < 100_000) return `${decimal(Math.floor(d / 100) / 10, 1)} ${S.unitKm}`;
	return `${Math.floor(d / 1000)} ${S.unitKm}`;
}

/** Graduation haute du compte-tours : le millier au-dessus du rupteur, avec un peu de marge. */
export function tachMax(redlineRpm: number): number {
	return Math.ceil((redlineRpm + 400) / 1000) * 1000;
}

/** Lien de partage : l'adresse courante avec ?seed=. */
export function shareUrl(href: string, seed: number): string {
	const url = new URL(href);
	url.searchParams.set('seed', String(seed >>> 0));
	url.hash = '';
	return url.toString();
}
