// Matériaux de la zone route. Aucune lumière ici : les catadioptres et le marquage brillent par un
// terme émissif rétroréfléchissant calculé à partir des uniforms partagés des phares.
import * as THREE from 'three';
import { shared } from '../core/shared';

/**
 * Greffe un terme rétroréfléchissant sur un MeshStandardMaterial : la surface renvoie la lumière des
 * phares vers la voiture quand elle est dans le faisceau, qu'elle lui fait face, et que l'œil est près
 * de la source. La couleur (vertex/instance comprise) teinte le retour. Le brouillard s'applique après.
 */
export function retro(mat: THREE.MeshStandardMaterial, gain: number): THREE.MeshStandardMaterial {
	const uGain = { value: gain };
	mat.onBeforeCompile = (shader) => {
		shader.uniforms.uHeadlightPos = shared.uHeadlightPos;
		shader.uniforms.uHeadlightDir = shared.uHeadlightDir;
		shader.uniforms.uHighBeam = shared.uHighBeam;
		shader.uniforms.uRetroGain = uGain;
		shader.vertexShader = shader.vertexShader
			.replace('#include <common>', '#include <common>\nvarying vec3 vNrWorld;')
			.replace(
				'#include <project_vertex>',
				`#include <project_vertex>
				vec4 nrW = vec4( transformed, 1.0 );
				#ifdef USE_INSTANCING
					nrW = instanceMatrix * nrW;
				#endif
				vNrWorld = ( modelMatrix * nrW ).xyz;`,
			);
		shader.fragmentShader = shader.fragmentShader
			.replace(
				'#include <common>',
				`#include <common>
				varying vec3 vNrWorld;
				uniform vec3 uHeadlightPos;
				uniform vec3 uHeadlightDir;
				uniform float uHighBeam;
				uniform float uRetroGain;`,
			)
			.replace(
				'#include <emissivemap_fragment>',
				`#include <emissivemap_fragment>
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
				}`,
			);
	};
	mat.customProgramCacheKey = () => 'nightroad-retro';
	return mat;
}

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
	all(): THREE.Material[];
}

export function createMaterials(): WorldMaterials {
	const m = {
		terrain: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1, metalness: 0 }),
		road: new THREE.MeshStandardMaterial({
			vertexColors: true,
			roughness: 0.92,
			metalness: 0,
			polygonOffset: true,
			polygonOffsetFactor: -1,
			polygonOffsetUnits: -2,
		}),
		marking: retro(
			new THREE.MeshStandardMaterial({
				color: 0xcfcfc6,
				roughness: 0.75,
				polygonOffset: true,
				polygonOffsetFactor: -2,
				polygonOffsetUnits: -4,
			}),
			0.55,
		),
		tree: new THREE.MeshStandardMaterial({ vertexColors: true, flatShading: true, roughness: 1 }),
		rock: new THREE.MeshStandardMaterial({ color: 0x5a5852, flatShading: true, roughness: 1 }),
		post: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }),
		reflector: retro(new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5 }), 7),
		rail: new THREE.MeshStandardMaterial({ color: 0x697077, roughness: 0.6, metalness: 0.4, flatShading: true, side: THREE.DoubleSide }),
		board: new THREE.MeshStandardMaterial({ color: 0x18263f, roughness: 0.8, side: THREE.DoubleSide }),
		chevron: retro(new THREE.MeshStandardMaterial({ color: 0x9a9a96, roughness: 0.6, side: THREE.DoubleSide }), 7),
		barrier: retro(new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.6 }), 5),
	};
	return {
		...m,
		all: () => Object.values(m),
	};
}
