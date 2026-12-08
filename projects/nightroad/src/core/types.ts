/**
 * CONTRAT de Night Road. Ce fichier appartient au chef d'équipe : on ne le modifie pas soi-même.
 * Un besoin de changement passe par le chef, qui tranche et prévient les autres zones.
 *
 * Conventions (voir aussi CONTRACT.md) :
 * - Monde : Y vers le haut, mètres, secondes, radians, repère main droite de three.js.
 * - Repère local de la voiture : avant = -Z, droite = +X, haut = +Y (comme une caméra three.js).
 *   Origine de la voiture = au sol, au milieu de l'empattement.
 * - « s » = abscisse curviligne : distance le long de l'axe de la route, en m, 0 au départ, croissante.
 * - « lateral » = décalage signé depuis l'axe de la route, + = côté `right` du repère de route.
 * - Paramètre `out` optionnel : s'il est fourni, la fonction le remplit et le rend (zéro allocation
 *   dans la boucle) ; sinon elle alloue. Fabriques dans core/util.ts.
 */
import type { Object3D, PerspectiveCamera, Quaternion, Scene, Vector3, WebGLRenderer } from 'three';

/* ── Commun ─────────────────────────────────────────────────────────────────── */

export type Quality = 'low' | 'medium' | 'high';
/** Revêtement sous la voiture : adhérence (voiture) et bruit de roulement (audio). */
export type Surface = 'asphalt' | 'gravel' | 'grass';
export type CameraMode = 'chase' | 'bumper';
/** Voitures jouables, détaillées dans core/cars.ts. */
export type CarModelId = 'civic' | 'bmw' | 'porsche';

/* ── Monde : zone « route », src/world/ ─────────────────────────────────────── */

/** Repère de la route à l'abscisse s. Vecteurs unitaires, en coordonnées monde. */
export interface RoadFrame {
	s: number;
	/** Centre de la chaussée, à la surface du revêtement. */
	position: Vector3;
	/** Sens de la route (vers s croissant). */
	tangent: Vector3;
	/** Normale de la chaussée (dévers compris). */
	up: Vector3;
	/** tangent × up. */
	right: Vector3;
	/** Largeur revêtue, bord à bord (accotements exclus), m. */
	width: number;
}

/** Point de la route le plus proche d'une position donnée. */
export interface RoadProjection {
	s: number;
	/** Décalage signé depuis l'axe, + = à droite. */
	lateral: number;
	/** Repère de la route en s. */
	frame: RoadFrame;
	/** Décalage latéral (≤ 0) de l'obstacle dur à gauche (glissière, paroi, lisière) ; -Infinity si aucun. */
	wallLeft: number;
	/** Décalage latéral (≥ 0) de l'obstacle dur à droite ; +Infinity si aucun. */
	wallRight: number;
}

export interface Ground {
	/** y du sol sous (x, z) : revêtement sur la route, terrain ailleurs. Cohérent avec ce qui est dessiné. */
	height: number;
	/** Normale unitaire du sol. */
	normal: Vector3;
	surface: Surface;
}

export interface Spawn {
	/** Posée au sol, voie de droite, quelques mètres après s = 0. */
	position: Vector3;
	/** Direction de marche, unitaire. */
	heading: Vector3;
}

export interface World {
	/** Racine de tout le monde : main.ts l'ajoute à la scène. */
	readonly object: Object3D;
	/** Streaming : génère devant, libère loin derrière, autour de `focus` (la voiture). */
	update(dt: number, focus: Vector3): void;
	/** Défini pour tout s ≥ 0, même hors des morceaux chargés. Déterministe pour une graine donnée. */
	sample(s: number, out?: RoadFrame): RoadFrame;
	/** `hintS` : abscisse connue récente, pour accélérer la recherche (la voiture passe la sienne). */
	project(p: Vector3, hintS?: number, out?: RoadProjection): RoadProjection;
	/** Appelé plusieurs fois par frame (4 roues + caméra) : doit être rapide. */
	groundAt(x: number, z: number, out?: Ground): Ground;
	spawn(): Spawn;
	setQuality(q: Quality): void;
	/** Libère géométries, matériaux, textures. */
	dispose(): void;
}

export interface WorldOptions {
	/** Entier 32 bits non signé. Même graine = même route. */
	seed: number;
	quality: Quality;
}
export type CreateWorld = (opts: WorldOptions) => World;

/* ── Voiture : zone « voiture », src/car/ ───────────────────────────────────── */

/** Commandes lissées, produites par l'Input (zone cockpit). */
export interface CarInput {
	/** 0..1 */
	throttle: number;
	/** 0..1. Boîte auto : maintenu à l'arrêt, il enclenche la marche arrière. */
	brake: number;
	/** -1 (gauche) .. 1 (droite). */
	steer: number;
	handbrake: boolean;
}

/** Constantes du moteur et de la boîte, fixées par la zone voiture. */
export interface CarSpecs {
	idleRpm: number;
	redlineRpm: number;
	/** Bascule de came VTEC (l'audio change de timbre au-dessus) ; null pour un moteur sans VTEC. */
	vtecRpm: number | null;
	/** Rapports avant. */
	gearCount: number;
	/** Vitesse de pointe, m/s. */
	topSpeed: number;
	/** Architecture du moteur, pour le son. */
	cylinders: number;
	layout: 'inline' | 'flat';
	turbo: boolean;
}

/** Une roue, ordre fixe : 0 avant gauche, 1 avant droite, 2 arrière gauche, 3 arrière droite. */
export interface WheelState {
	/** Point de contact au sol, monde (sur le sol même en l'air : projection sous la roue). */
	contact: Vector3;
	/** 0..1 : glisse de ce pneu (latérale et longitudinale). Traces au-delà de ~0,35, fumée plus haut. */
	slip: number;
	grounded: boolean;
	surface: Surface;
}

/** Repères accrochés au modèle. Chacun suit la caisse (roulis, tangage compris). */
export interface CarAnchors {
	/** Centre de chaque optique avant ; son -Z local = direction d'éclairage. */
	headlightL: Object3D;
	headlightR: Object3D;
	/** Centre de chaque feu arrière ; son +Z local pointe vers l'arrière. */
	taillightL: Object3D;
	taillightR: Object3D;
	/** Point que vise la caméra de poursuite. */
	cameraTarget: Object3D;
	/** Position de la vue pare-chocs ; son -Z local = regard. */
	bumperCam: Object3D;
}

export interface CarState {
	/** = object.position (au sol, milieu de l'empattement). */
	position: Vector3;
	/** = object.quaternion. */
	quaternion: Quaternion;
	/** Avant de la caisse, unitaire, monde. */
	forward: Vector3;
	/** m/s, monde. */
	velocity: Vector3;
	/** m/s signée le long de forward (négative en marche arrière). */
	speed: number;
	rpm: number;
	/** -1 = R, 0 = N, 1..gearCount. */
	gear: number;
	/** Commandes appliquées (après filtrage de la voiture). */
	throttle: number;
	brake: number;
	/** Feux stop allumés. */
	braking: boolean;
	/** Feux de recul allumés. */
	reversing: boolean;
	/** Braquage des roues avant, rad, + = à droite. */
	steerAngle: number;
	/** 0..1 : glisse des pneus (crissement). */
	slip: number;
	/** Revêtement sous les roues avant. */
	surface: Surface;
	airborne: boolean;
	highBeam: boolean;
	/** Vitesse d'impact (m/s) d'un choc survenu pendant ce update, 0 sinon. */
	impact: number;
	/** Dernière projection sur la route (null avant le premier update). */
	road: RoadProjection | null;
	/** Les 4 roues (voir WheelState), tenues à jour à chaque update. */
	wheels: readonly [WheelState, WheelState, WheelState, WheelState];
}

export interface Car {
	readonly object: Object3D;
	readonly anchors: CarAnchors;
	readonly state: Readonly<CarState>;
	/** Specs de la voiture choisie : changent avec setModel. À relire à chaque frame, sans les garder en cache. */
	readonly specs: Readonly<CarSpecs>;
	/** Voiture choisie : visuel, specs et comportement. */
	readonly model: CarModelId;
	/**
	 * Change de voiture (core/cars.ts). La physique et les specs basculent tout de suite. Le visuel
	 * se charge en asynchrone : le précédent (ou la low-poly de repli) reste en place jusqu'à ce que
	 * le nouveau soit prêt. Appelé par main.ts au démarrage et à chaque changement de settings.car.
	 */
	setModel(id: CarModelId): void;
	/** dt ≤ 1/20 s (borné par main.ts) ; sous-pas internes si besoin. Gère aussi feux stop/recul. */
	update(dt: number, input: CarInput, world: World): void;
	/** À l'arrêt, posée au sol, orientée selon heading. */
	reset(position: Vector3, heading: Vector3): void;
	setHighBeam(on: boolean): void;
	dispose(): void;
}
export type CreateCar = () => Car;

export interface ChaseCamera {
	readonly mode: CameraMode;
	setMode(mode: CameraMode): void;
	/** Effets de vitesse (FOV élargi, secousses). Coupés : FOV fixe, aucune secousse. Réglage joueur. */
	setSpeedFx(on: boolean): void;
	/** Gère position, visée et fov de la caméra ; ne passe jamais sous le sol. */
	update(dt: number, car: Car, world: World): void;
	/** Place la caméra sans lissage (après un reset ou une nouvelle route). */
	snap(car: Car, world: World): void;
}
/** L'aspect de la caméra est géré par main.ts, le reste par la ChaseCamera. */
export type CreateChaseCamera = (camera: PerspectiveCamera) => ChaseCamera;

/* ── Nuit : zone « nuit », src/night/ ───────────────────────────────────────── */

export interface NightOptions {
	renderer: WebGLRenderer;
	scene: Scene;
	camera: PerspectiveCamera;
	car: Car;
	quality: Quality;
}

export interface Night {
	/** Ciel, phares (suivent car.anchors), lune… */
	update(dt: number): void;
	/** Dessine la frame (post-traitement compris). Seul appel de rendu de la boucle. */
	render(): void;
	/** Taille CSS du conteneur et devicePixelRatio : la nuit choisit le pixel ratio effectif. */
	resize(width: number, height: number, pixelRatio: number): void;
	setQuality(q: Quality): void;
	dispose(): void;
}
export type CreateNight = (opts: NightOptions) => Night;

/* ── Effets : zone « effets », src/fx/ ──────────────────────────────────────── */

export interface FxOptions {
	scene: Scene;
	car: Car;
	quality: Quality;
}

/** Traces de pneus, fumée de glisse… Tout en espace monde, ajouté à la scène par le module lui-même. */
export interface Fx {
	/** Après car.update et world.update. En pause, main.ts ne l'appelle pas. */
	update(dt: number): void;
	/** Efface traces et fumée (nouvelle route, voiture replacée). */
	reset(): void;
	setQuality(q: Quality): void;
	dispose(): void;
}
export type CreateFx = (opts: FxOptions) => Fx;

/* ── Cockpit : zone « cockpit », src/ui/ et src/audio/ ──────────────────────── */

/** Actions ponctuelles traitées par main.ts. La pause, elle, reste interne à l'UI. */
export type InputAction = 'toggleHighBeam' | 'toggleCamera' | 'resetCar';

export interface Input {
	/** État lissé à cet instant (le lissage du volant au clavier se fait ici). */
	read(dt: number): CarInput;
	/** Actions survenues depuis le dernier appel ; la file est vidée. */
	consumeActions(): InputAction[];
}

export interface HudInfo {
	fps: number;
	/** Distance parcourue depuis la dernière nouvelle route, m. */
	odometer: number;
	seed: number;
}

export interface UiHooks {
	/** Premier geste de l'utilisateur (clic, touche, bouton manette) : main.ts lance la conduite et l'audio. */
	onStart(): void;
	onPauseChange(paused: boolean): void;
	/** Demande d'une nouvelle route (nouvelle graine). */
	onNewRoad(): void;
}

export interface Ui {
	readonly input: Input;
	readonly started: boolean;
	readonly paused: boolean;
	/** HUD : appelé à chaque frame. */
	update(dt: number, state: Readonly<CarState>, specs: Readonly<CarSpecs>, info: HudInfo): void;
	dispose(): void;
}
/** `root` = #ui, plein écran, pointer-events: none (chaque élément interactif remet auto). */
export type CreateUi = (root: HTMLElement, hooks: UiHooks) => Ui;

export interface Audio {
	/** Appelé depuis UiHooks.onStart, donc dans un geste utilisateur (politique autoplay). */
	start(): Promise<void>;
	update(dt: number, state: Readonly<CarState>, specs: Readonly<CarSpecs>): void;
	/** 0..1, déjà multiplié par « muet » côté main.ts. */
	setVolume(v: number): void;
	setPaused(paused: boolean): void;
	dispose(): void;
}
export type CreateAudio = () => Audio;
