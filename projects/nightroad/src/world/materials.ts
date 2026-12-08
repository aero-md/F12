// Matériaux de la zone route. Aucune lumière ici : les catadioptres et le marquage brillent par un
// terme émissif rétroréfléchissant calculé à partir des uniforms partagés des phares.
// Le détail (asphalte, gravier, terrain, roche, écorce, peinture usée) vient d'une texture
// procédurale unique (textures.ts) échantillonnée à plusieurs échelles, greffée par onBeforeCompile
// sur des MeshStandardMaterial : lumières, ombres et brouillard restent ceux de three.
import * as THREE from 'three';
import { shared } from '../core/shared';

/** Morceaux de GLSL greffés sur un matériau standard. */
interface Graft {
	/** Clé de cache du programme : unique par variante de shader. */
	key: string;
	uniforms?: Record<string, THREE.IUniform>;
	/** Déclarations du vertex shader (attributs, varyings). */
	vertexPars?: string;
	/** Après `begin_vertex` (dispose de `position`, `normal`, `transformed`). */
	vertex?: string;
	fragmentPars?: string;
	/** Remplace `color_fragment` (sinon on l'ajoute après). Doit gérer diffuseColor. */
	color?: string;
	replaceColor?: boolean;
	/** Après `roughnessmap_fragment` (roughnessFactor). */
	rough?: string;
	/** Après `normal_fragment_maps` (normal, en repère vue). */
	normal?: string;
}

/** Fonctions communes du détail, côté fragment. */
const DETAIL_PARS = /* glsl */ `
uniform sampler2D tNrDetail;
uniform float uNrBump;
uniform float uNrDetail;
uniform float uNrScale;
// Moyennes des canaux R (enrobé : liant sombre, gravillons clairs) et G (gravier), pour centrer.
#define NR_R 0.21
#define NR_G 0.38
/** Trait fin anti-crénelé : demi-largeur hw (unités de x), élargi à ~1 px et atténué d'autant. */
float nrLine( float x, float hw ) {
	float fw = max( fwidth( x ), 1e-5 );
	float w = max( hw, 0.5 * fw );
	return ( 1.0 - smoothstep( w - 0.5 * fw, w + 0.5 * fw, abs( x ) ) ) * ( hw / w );
}
float nrHash( float n ) { return fract( sin( n * 12.9898 + 4.1414 ) * 43758.5453 ); }
/**
 * Relief : dH = écart de hauteur (m) d'un pixel à l'autre en x et y écran. Formule de Mikkelsen non
 * normalisée : la pente est vraie en mètres, donc le relief s'efface de lui-même au loin (mipmaps).
 */
vec3 nrBump( vec3 surfPos, vec3 n, vec2 dH ) {
	vec3 sx = dFdx( surfPos );
	vec3 sy = dFdy( surfPos );
	vec3 r1 = cross( sy, n );
	vec3 r2 = cross( n, sx );
	float det = dot( sx, r1 );
	vec3 grad = sign( det ) * ( dH.x * r1 + dH.y * r2 );
	return normalize( abs( det ) * n - grad );
}
`;

/**
 * Terme rétroréfléchissant : la surface renvoie la lumière des phares vers la voiture quand elle est
 * dans le faisceau, qu'elle lui fait face, et que l'œil est près de la source. La couleur
 * (vertex/instance comprise, peinture usée comprise) teinte le retour. Le brouillard s'applique après.
 */
const RETRO_VERT = /* glsl */ `
vec4 nrW = vec4( transformed, 1.0 );
#ifdef USE_INSTANCING
	nrW = instanceMatrix * nrW;
#endif
vNrWorld = ( modelMatrix * nrW ).xyz;`;

const RETRO_PARS = /* glsl */ `
varying vec3 vNrWorld;
uniform vec3 uHeadlightPos;
uniform vec3 uHeadlightDir;
uniform float uHighBeam;
uniform float uRetroGain;`;

const RETRO_FRAG = /* glsl */ `
{
	vec3 nrL = uHeadlightPos - vNrWorld;
	float nrD = max( length( nrL ), 1e-3 );
	vec3 nrLd = nrL / nrD;
	float nrCos = dot( -nrLd, uHeadlightDir );
	float nrCone = smoothstep( mix( 0.80, 0.90, uHighBeam ), mix( 0.975, 0.995, uHighBeam ), nrCos );
	nrCone = max( nrCone, 0.25 * smoothstep( 0.6, 0.85, nrCos ) );
	float nrFall = clamp( 1.0 - nrD / mix( 110.0, 280.0, uHighBeam ), 0.0, 1.0 );
	nrFall *= nrFall;
	vec3 nrLv = ( viewMatrix * vec4( nrLd, 0.0 ) ).xyz;
	float nrFace = smoothstep( 0.0, 0.35, dot( normal, nrLv ) );
	vec3 nrV = normalize( cameraPosition - vNrWorld );
	float nrObs = 0.3 + 0.7 * smoothstep( 0.9, 0.998, dot( nrV, nrLd ) );
	totalEmissiveRadiance += diffuseColor.rgb * uRetroGain * nrCone * nrFall * nrFace * nrObs;
}`;

/** Uniforms communs du détail (réglables en direct). */
export interface DetailUniforms {
	tNrDetail: { value: THREE.Texture };
	uNrBump: { value: number };
	uNrDetail: { value: number };
	uNrScale: { value: number };
}

/** Greffe le détail et/ou le terme rétroréfléchissant (gain > 0) sur un matériau standard. */
function graft<M extends THREE.MeshStandardMaterial>(mat: M, g: Graft | null, du: DetailUniforms, retroGain = 0): M {
	const uGain = { value: retroGain };
	mat.onBeforeCompile = (shader) => {
		let vs = shader.vertexShader;
		let fs = shader.fragmentShader;
		if (retroGain > 0) {
			shader.uniforms.uHeadlightPos = shared.uHeadlightPos;
			shader.uniforms.uHeadlightDir = shared.uHeadlightDir;
			shader.uniforms.uHighBeam = shared.uHighBeam;
			shader.uniforms.uRetroGain = uGain;
			vs = vs
				.replace('#include <common>', '#include <common>\nvarying vec3 vNrWorld;')
				.replace('#include <project_vertex>', `#include <project_vertex>\n${RETRO_VERT}`);
			fs = fs
				.replace('#include <common>', `#include <common>\n${RETRO_PARS}`)
				.replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n${RETRO_FRAG}`);
		}
		if (g) {
			Object.assign(shader.uniforms, du);
			for (const [k, u] of Object.entries(g.uniforms ?? {})) shader.uniforms[k] = u;
			if (g.vertexPars) vs = vs.replace('#include <common>', `#include <common>\n${g.vertexPars}`);
			if (g.vertex) vs = vs.replace('#include <begin_vertex>', `#include <begin_vertex>\n${g.vertex}`);
			fs = fs.replace('#include <common>', `#include <common>\n${DETAIL_PARS}\n${g.fragmentPars ?? ''}`);
			if (g.color) fs = fs.replace('#include <color_fragment>', g.replaceColor ? g.color : `#include <color_fragment>\n${g.color}`);
			if (g.rough) fs = fs.replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>\n${g.rough}`);
			if (g.normal) fs = fs.replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>\n${g.normal}`);
		}
		shader.vertexShader = vs;
		shader.fragmentShader = fs;
	};
	const key = `nightroad-${g?.key ?? 'plain'}${retroGain > 0 ? '-retro' : ''}`;
	mat.customProgramCacheKey = () => key;
	return mat;
}

/* ── Chaussée : asphalte, gravier, rampe ─────────────────────────────────────
 * Attribut aRoad = (latéral m, v = s modulo 1024 m, demi-largeur revêtue, bord de l'accotement). */
const ROAD: Omit<Graft, 'uniforms'> = {
	key: 'road',
	vertexPars: 'attribute vec4 aRoad;\nvarying vec4 vRoad;',
	vertex: 'vRoad = aRoad;',
	fragmentPars: 'varying vec4 vRoad;\nuniform vec3 uAsphalt;\nuniform vec3 uGravel;\nuniform vec3 uSkirt;',
	replaceColor: true,
	color: /* glsl */ `
	float rdLat = vRoad.x;
	float rdV = vRoad.y;
	float rdHw = vRoad.z;
	float rdEdge = vRoad.w;
	float rdAl = abs( rdLat );
	vec2 rdP = vec2( rdLat, rdV );
	vec2 rdUv = rdP * uNrScale;
	vec4 rdF = texture2D( tNrDetail, rdUv );
	vec4 rdC = texture2D( tNrDetail, rdP * 0.125 );
	vec4 rdM = texture2D( tNrDetail, rdP * ( 1.0 / 32.0 ) );

	// Bords irréguliers : l'enrobé s'effrite dans le gravier.
	float rdRag = ( rdM.a - 0.5 ) * 0.2 + ( rdC.a - 0.5 ) * 0.1;
	float rdFw = max( fwidth( rdAl ), 1e-4 );
	float rdAsph = 1.0 - smoothstep( -rdFw, rdFw, rdAl - rdHw + rdRag );
	float rdSk = smoothstep( -rdFw, rdFw, rdAl - rdEdge - 0.04 + rdRag * 0.5 );

	// Traces de roues : ±0,74 m autour du milieu de chaque voie ; entre les deux, une ligne d'huile.
	float rdLane = abs( rdAl - rdHw * 0.5 );
	float rdTr = 1.0 - smoothstep( 0.14, 0.38, abs( rdLane - 0.74 ) );
	float rdOil = 1.0 - smoothstep( 0.06, 0.3, rdLane );

	// Rustines : une case de 16 m sur trois ou quatre, rectangle d'enrobé plus neuf, joint de bitume.
	float rdCell = floor( rdV / 16.0 );
	float rdH1 = nrHash( rdCell );
	float rdH2 = nrHash( rdCell + 7.13 );
	float rdH3 = nrHash( rdCell + 3.77 );
	float rdSide = nrHash( rdCell + 11.9 ) < 0.5 ? -1.0 : 1.0;
	float rdV0 = rdCell * 16.0 + 1.0 + rdH2 * 6.0;
	float rdV1 = rdV0 + 1.5 + rdH3 * 7.0;
	float rdL0 = rdSide * rdHw * ( 0.04 + 0.3 * rdH3 );
	float rdL1 = rdSide * rdHw * ( 0.5 + 0.42 * rdH2 );
	float rdBox = max( max( min( rdL0, rdL1 ) - rdLat, rdLat - max( rdL0, rdL1 ) ), max( rdV0 - rdV, rdV - rdV1 ) );
	float rdOn = step( rdH1, 0.3 );
	float rdBw = max( fwidth( rdBox ), 1e-4 );
	float rdPatch = rdOn * ( 1.0 - smoothstep( -rdBw, rdBw, rdBox ) );
	float rdSeam = rdOn * nrLine( rdBox, 0.018 );

	// Asphalte.
	float rdGc = mix( 1.0, 0.4, rdTr ) * mix( 1.0, 0.55, rdPatch );
	float rdSh = 1.0 + ( rdF.r - NR_R ) * 0.75 * rdGc;
	rdSh *= 0.86 + 0.28 * rdM.a;
	rdSh *= 1.0 + 0.08 * rdTr - 0.08 * rdOil;
	rdSh *= mix( 1.0, 0.8, rdPatch );
	// Fissures colmatées (grandes, bitume) dans les zones fatiguées, fines fissures ailleurs.
	float rdCrk = clamp( 0.7 * rdM.b * smoothstep( 0.45, 0.7, rdC.a ) + 0.8 * rdC.b * smoothstep( 0.62, 0.82, rdM.a ), 0.0, 1.0 );
	rdSh *= 1.0 - 0.45 * rdCrk * ( 1.0 - rdPatch );
	rdSh *= 1.0 - 0.6 * rdSeam;
	// Joint longitudinal de mise en œuvre, près de l'axe.
	rdSh *= 1.0 - 0.3 * nrLine( rdLat - 0.07 + ( rdM.a - 0.5 ) * 0.05, 0.008 ) * ( 1.0 - rdPatch );
	// +5 % : rustines, huile et fissures assombrissaient la moyenne ; l'albédo moyen reste celui des aplats.
	vec3 rdAs = uAsphalt * rdSh * 1.05;

	// Gravier de l'accotement, puis rampe (gravier et terre mêlés, plus sombre).
	vec3 rdGr = uGravel * ( 1.0 + 1.1 * ( rdF.g - NR_G ) ) * ( 0.85 + 0.3 * rdM.a );
	vec3 rdSkC = uSkirt * ( 1.0 + 0.9 * ( mix( rdF.g, rdF.r, 0.5 ) - 0.5 * ( NR_G + NR_R ) ) ) * ( 0.85 + 0.3 * rdM.a );
	vec3 rdFlat = mix( mix( uGravel, uSkirt, rdSk ), uAsphalt, rdAsph );
	diffuseColor.rgb *= mix( rdFlat, mix( mix( rdGr, rdSkC, rdSk ), rdAs, rdAsph ), uNrDetail );
	float rdRough = mix( 1.0, mix( 0.94, 0.78, rdTr ) + 0.04 * rdPatch, rdAsph );

	// Relief : gravillons de l'enrobé (lissés dans les traces), cailloux du gravier.
	vec4 rdFx = texture2D( tNrDetail, rdUv + dFdx( rdUv ) );
	vec4 rdFy = texture2D( tNrDetail, rdUv + dFdy( rdUv ) );
	float rdKa = rdAsph * 0.0015 * rdGc;
	float rdKg = ( 1.0 - rdAsph ) * 0.008;
	float rdH0 = rdKa * rdF.r + rdKg * rdF.g;
	vec2 rdDH = uNrBump * vec2( rdKa * rdFx.r + rdKg * rdFx.g - rdH0, rdKa * rdFy.r + rdKg * rdFy.g - rdH0 );
	`,
	rough: 'roughnessFactor = rdRough;',
	normal: 'normal = nrBump( - vViewPosition, normal, rdDH );',
};

/* ── Marquage : peinture usée ───────────────────────────────────────────────
 * Attribut aPaint = (latéral m, v). L'usure baisse aussi le retour rétroréfléchissant. */
const PAINT: Graft = {
	key: 'paint',
	vertexPars: 'attribute vec2 aPaint;\nvarying vec2 vPaint;',
	vertex: 'vPaint = aPaint;',
	fragmentPars: 'varying vec2 vPaint;',
	color: /* glsl */ `
	vec4 ptF = texture2D( tNrDetail, vPaint * 0.5 );
	vec4 ptM = texture2D( tNrDetail, vPaint * ( 1.0 / 16.0 ) );
	float ptWear = smoothstep( 0.4, 0.8, ptM.a + ( ptF.a - 0.5 ) * 0.35 );
	float ptSpeck = smoothstep( 0.6, 0.85, ptF.r );
	// × 1,08 : l'usure ne doit pas baisser la peinture (ni son retour) en moyenne.
	diffuseColor.rgb *= mix( 1.0, 1.08 * ( 1.0 - 0.5 * ptWear * ( 0.4 + 0.6 * ptF.r ) ) * ( 1.0 - 0.35 * ptSpeck ) * ( 1.0 - 0.4 * ptM.b ), uNrDetail );
	`,
};

/* ── Terrain : herbe, sous-bois, terre, roche, en triplanaire ───────────────
 * Attributs aTex = (x, z) modulo 1024 m (précision), aMat = (forêt, terre, roche, hauteur au-dessus
 * de la route). La normale de facette (flatShading) choisit la projection et ajoute la roche. */
const TERRAIN: Omit<Graft, 'uniforms'> = {
	key: 'terrain',
	vertexPars: 'attribute vec2 aTex;\nattribute vec4 aMat;\nvarying vec3 vTr;\nvarying vec4 vMat;',
	vertex: 'vTr = vec3( aTex.x, position.y, aTex.y );\nvMat = aMat;',
	fragmentPars: 'varying vec3 vTr;\nvarying vec4 vMat;\nuniform vec3 uRock;',
	replaceColor: true,
	color: /* glsl */ `
	vec3 trNv = normalize( cross( dFdx( vViewPosition ), dFdy( vViewPosition ) ) );
	vec3 trN = normalize( ( vec4( trNv, 0.0 ) * viewMatrix ).xyz );
	vec3 trW = trN * trN;
	trW *= trW;
	trW /= trW.x + trW.y + trW.z;
	float trSc = 0.25 * uNrScale;
	vec4 trT = texture2D( tNrDetail, vTr.xz * trSc );
	vec4 trX = texture2D( tNrDetail, vTr.zy * trSc );
	vec4 trZ = texture2D( tNrDetail, vTr.xy * trSc );
	vec4 trM = texture2D( tNrDetail, vTr.xz * ( 1.0 / 32.0 ) );
	vec4 trD = trT * trW.y + trX * trW.x + trZ * trW.z;

	// Plus haut que la route (crêtes) : plus sec, plus de roche.
	float trHigh = smoothstep( 25.0, 80.0, vMat.w + ( trM.a - 0.5 ) * 30.0 );
	float trRockF = smoothstep( 0.80 + 0.05 * trHigh, 0.68 + 0.05 * trHigh, trN.y + ( trM.a - 0.5 ) * 0.08 );
	float trRock = max( vMat.z, trRockF );
	vec3 trBase = mix( vColor.rgb, uRock * ( 0.9 + 0.2 * trM.r ), clamp( trRock - vMat.z, 0.0, 1.0 ) );

	float trGr = 1.0 + 0.76 * ( 0.55 * ( trT.r - NR_R ) + 0.45 * ( trT.a - 0.5 ) );
	vec3 trGrass = trGr * mix( vec3( 1.1, 1.03, 0.8 ), vec3( 0.92, 1.04, 0.98 ), smoothstep( 0.3, 0.7, trM.a ) );
	trGrass *= mix( vec3( 1.0 ), vec3( 1.12, 1.04, 0.82 ), 0.6 * trHigh );
	vec3 trFloor = vec3( 1.0 + 0.5 * ( trT.r - NR_R ) + 0.26 * ( trT.g - NR_G ) );
	vec3 trDirt = vec3( 1.0 + 0.45 * ( trT.r - NR_R ) + 0.5 * ( trT.g - NR_G ) );
	float trStr = 0.5 + 0.5 * sin( vTr.y * 2.6 + trD.a * 5.0 );
	vec3 trRk = vec3( ( 0.7 + 0.6 * trD.a ) * ( 1.0 - 0.6 * trD.b ) * ( 0.88 + 0.24 * trStr ) * ( 1.0 + 0.3 * ( trD.r - NR_R ) ) );
	vec3 trDet = mix( trGrass, trFloor, vMat.x );
	trDet = mix( trDet, trDirt, vMat.y );
	trDet = mix( trDet, trRk, trRock );
	diffuseColor.rgb *= trBase * mix( vec3( 1.0 ), trDet, uNrDetail );
	`,
};

/* ── Rochers : triplanaire en repère objet (le motif suit chaque rocher) ──── */
const ROCK: Graft = {
	key: 'rock',
	vertexPars: 'varying vec3 vObj;\nvarying vec3 vObjN;',
	vertex: 'vObj = position;\nvObjN = normal;',
	fragmentPars: 'varying vec3 vObj;\nvarying vec3 vObjN;',
	color: /* glsl */ `
	vec3 rkN = normalize( vObjN );
	vec3 rkW = rkN * rkN * abs( rkN );
	rkW /= rkW.x + rkW.y + rkW.z;
	vec3 rkP = vObj * ( 0.45 * uNrScale );
	vec4 rkD = texture2D( tNrDetail, rkP.zy ) * rkW.x + texture2D( tNrDetail, rkP.xz ) * rkW.y + texture2D( tNrDetail, rkP.xy ) * rkW.z;
	float rk = ( 0.7 + 0.6 * rkD.a ) * ( 1.0 - 0.6 * rkD.b ) * ( 1.0 + 0.3 * ( rkD.r - NR_R ) );
	// Lichen sur le dessus.
	float rkLi = smoothstep( 0.6, 0.85, rkD.a ) * smoothstep( 0.3, 0.8, rkN.y ) * 0.6;
	diffuseColor.rgb *= mix( vec3( 1.0 ), rk * mix( vec3( 1.0 ), vec3( 0.95, 1.08, 0.78 ), rkLi ), uNrDetail );
	`,
};

/* ── Conifères : écorce striée sur le tronc, étages de branches sur les cônes ─ */
const TREE: Graft = {
	key: 'tree',
	vertexPars: 'varying vec3 vObj;\nvarying vec3 vObjN;',
	vertex: 'vObj = position;\nvObjN = normal;',
	fragmentPars: 'varying vec3 vObj;\nvarying vec3 vObjN;',
	color: /* glsl */ `
	float tkTrunk = step( length( vObj.xz ), 0.32 ) * step( vObj.y, 1.6 );
	vec2 tkS = mix( vec2( 0.6, 1.6 ), vec2( 3.0, 0.25 ), tkTrunk ) * uNrScale;
	vec3 tkN = normalize( vObjN );
	float tkWx = tkN.x * tkN.x;
	float tkWz = tkN.z * tkN.z;
	vec4 tkD = ( texture2D( tNrDetail, vObj.zy * tkS ) * tkWx + texture2D( tNrDetail, vObj.xy * tkS ) * tkWz ) / ( tkWx + tkWz + 1e-4 );
	float tkBark = ( 1.0 + 0.8 * ( tkD.r - NR_R ) ) * ( 1.0 - 0.45 * tkD.b );
	float tkNeedle = ( 0.8 + 0.4 * tkD.a ) * ( 1.0 + 0.24 * ( tkD.r - NR_R ) );
	diffuseColor.rgb *= mix( 1.0, mix( tkNeedle, tkBark, tkTrunk ), uNrDetail );
	`,
};

export interface WorldMaterials {
	terrain: THREE.MeshStandardMaterial;
	road: THREE.MeshStandardMaterial;
	marking: THREE.MeshStandardMaterial;
	tree: THREE.MeshStandardMaterial;
	rock: THREE.MeshStandardMaterial;
	post: THREE.MeshStandardMaterial;
	reflector: THREE.MeshStandardMaterial;
	rail: THREE.MeshStandardMaterial;
	board: THREE.MeshStandardMaterial;
	chevron: THREE.MeshStandardMaterial;
	barrier: THREE.MeshStandardMaterial;
	/** Uniforms du détail, partagés par tous les matériaux texturés (réglages en direct). */
	detail: DetailUniforms;
	all(): THREE.Material[];
}

/** Couleurs de base (sRGB), partagées avec la géométrie. */
export const PALETTE = {
	asphalt: 0x3a3a3e,
	gravel: 0x4b4841,
	skirt: 0x35332d,
	rock: 0x5a5852,
};

export function createMaterials(detail: THREE.Texture): WorldMaterials {
	const du: DetailUniforms = { tNrDetail: { value: detail }, uNrBump: { value: 1 }, uNrDetail: { value: 1 }, uNrScale: { value: 1 } };
	const col = (hex: number) => ({ value: new THREE.Color(hex) });
	const m = {
		terrain: graft(
			new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, metalness: 0 }),
			{ ...TERRAIN, uniforms: { uRock: col(PALETTE.rock) } },
			du,
		),
		road: graft(
			new THREE.MeshStandardMaterial({
				roughness: 0.92,
				metalness: 0,
				polygonOffset: true,
				polygonOffsetFactor: -1,
				polygonOffsetUnits: -2,
			}),
			{ ...ROAD, uniforms: { uAsphalt: col(PALETTE.asphalt), uGravel: col(PALETTE.gravel), uSkirt: col(PALETTE.skirt) } },
			du,
		),
		marking: graft(
			new THREE.MeshStandardMaterial({
				color: 0xcfcfc6,
				roughness: 0.75,
				polygonOffset: true,
				polygonOffsetFactor: -2,
				polygonOffsetUnits: -4,
			}),
			PAINT,
			du,
			0.55,
		),
		tree: graft(new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }), TREE, du),
		rock: graft(new THREE.MeshStandardMaterial({ color: PALETTE.rock, flatShading: true, roughness: 1 }), ROCK, du),
		post: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }),
		reflector: graft(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }), null, du, 7),
		rail: new THREE.MeshStandardMaterial({ color: 0x697077, roughness: 0.6, metalness: 0.4, flatShading: true, side: THREE.DoubleSide }),
		board: new THREE.MeshStandardMaterial({ color: 0x18263f, roughness: 0.8, side: THREE.DoubleSide }),
		chevron: graft(new THREE.MeshStandardMaterial({ color: 0x9a9a96, roughness: 0.6, side: THREE.DoubleSide }), null, du, 7),
		barrier: graft(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), null, du, 5),
	};
	return {
		...m,
		detail: du,
		all: () => Object.values(m),
	};
}
