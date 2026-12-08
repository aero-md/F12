// Tous les textes de l'interface, en français. Rien d'affiché ne doit vivre ailleurs.

export const S = {
	title: 'Night Road',
	tagline: 'Une route de col, la nuit, les phares.',
	/** Bandeau permanent en haut au centre : le jeu est en chantier. */
	wip: 'Work in progress',
	home: '← F12',
	homeLabel: 'Retour à l’accueil F12',

	startKeys: 'Appuyez sur une touche pour démarrer',
	startTouch: 'Touchez l’écran pour démarrer',
	startPad: 'ou un bouton de la manette',

	pause: 'Pause',
	resume: 'Reprendre',
	newRoad: 'Nouvelle route',
	resetCar: 'Replacer la voiture',
	fullscreen: 'Plein écran',
	exitFullscreen: 'Quitter le plein écran',
	settings: 'Réglages',
	seed: 'Graine',
	copyLink: 'Copier le lien',
	copied: 'Lien copié',
	copyFailed: 'Copie impossible',
	shareHint: 'Même graine, même route : ajoutez ?seed= à l’adresse.',

	car: 'Voiture',
	credits: 'Crédits',
	creditsIntro: 'Modèles 3D des voitures :',
	creditBy: 'par',
	creditLicense: 'Licence',
	creditChanges: 'Modifications :',

	quality: 'Qualité',
	qualityLow: 'Basse',
	qualityMedium: 'Moyenne',
	qualityHigh: 'Haute',
	volume: 'Volume',
	mute: 'Muet',
	units: 'Unités',
	camera: 'Caméra',
	cameraChase: 'Poursuite',
	cameraBumper: 'Pare-chocs',
	speedFx: 'Effets de vitesse',
	speedFxOn: 'Activés',
	speedFxOff: 'Désactivés',
	hud: 'HUD',
	hudOn: 'Affiché',
	hudOff: 'Masqué',

	controls: 'Commandes',
	keyboard: 'Clavier',
	gamepad: 'Manette',
	touch: 'Tactile',

	unitKmh: 'km/h',
	unitMph: 'mph',
	unitKm: 'km',
	unitM: 'm',
	unitMi: 'mi',
	vtec: 'VTEC',
	fps: 'i/s',

	touchSteer: 'Volant',
	touchGas: 'Gaz',
	touchBrake: 'Frein',
	touchHandbrake: 'Frein à main',
	touchPause: 'Pause',
	touchBeam: 'Pleins phares',
	touchCamera: 'Caméra',
	touchReset: 'Replacer',
} as const;

/** Libellés des commandes : [touches, action]. Les lettres de conduite sont résolues selon la disposition. */
export const KEY_HELP: readonly (readonly [string, string])[] = [
	['{drive} · ↑ ← ↓ →', 'Conduire'],
	['Espace', 'Frein à main'],
	['H', 'Codes / pleins phares'],
	['C', 'Caméra'],
	['R', 'Replacer la voiture'],
	['Échap · P', 'Pause'],
];

export const PAD_HELP: readonly (readonly [string, string])[] = [
	['RT · LT', 'Accélérer · freiner'],
	['Stick gauche', 'Braquer'],
	['A', 'Frein à main'],
	['Y', 'Phares'],
	['B', 'Caméra'],
	['X', 'Replacer'],
	['Start', 'Pause'],
];

export const TOUCH_HELP: readonly (readonly [string, string])[] = [
	['Barre de gauche', 'Glisser pour braquer'],
	['Pédales à droite', 'Gaz · frein'],
	['Frein maintenu', 'Marche arrière à l’arrêt'],
];

/** Frein maintenu à l'arrêt : rappel commun aux trois listes. */
export const REVERSE_HINT = 'Frein maintenu à l’arrêt : marche arrière';
