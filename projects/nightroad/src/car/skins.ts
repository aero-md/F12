// Habillages GLB des voitures (public/models/*.glb, produits par scripts/models/build.ts).
// Un GLB contient : le nœud `body` (primitives par matériau nommé), `lights` (optiques émissives),
// `wheel_FL|FR|RL|RR` (géométrie centrée sur le moyeu, translation = moyeu) et des nœuds vides
// `anchor_*`. Les matériaux du fichier sont remplacés par ceux de la voiture, partagés entre tous
// les modèles : un changement de voiture ne compile aucun shader.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { CarAnchors } from '../core/types';

export type AnchorName = keyof CarAnchors;
const ANCHORS: readonly AnchorName[] = ['headlightL', 'headlightR', 'taillightL', 'taillightR', 'cameraTarget', 'bumperCam'];
const WHEELS = ['FL', 'FR', 'RL', 'RR'] as const;
/** Matériaux émissifs : pas d'ombre portée. */
const LIGHT_MATERIALS = new Set(['head', 'tail', 'reverse', 'brake3', 'plate', 'garnish', 'grille']);

export interface Skin {
	/** Caisse et optiques, repère voiture. */
	body: THREE.Object3D;
	/** AVG, AVD, ARG, ARD, centrées sur leur moyeu. */
	wheels: THREE.Object3D[];
	hubs: THREE.Vector3[];
	anchors: Partial<Record<AnchorName, THREE.Vector3>>;
	/** Boîte englobante de la caisse. */
	box: THREE.Box3;
	dispose(): void;
}

const loader = new GLTFLoader();

export async function loadSkin(url: string, materials: Readonly<Record<string, THREE.Material>>): Promise<Skin> {
	const gltf = await loader.loadAsync(url);
	const scene = gltf.scene;
	const geometries: THREE.BufferGeometry[] = [];
	const replaced = new Set<THREE.Material>();
	scene.traverse((o) => {
		const mesh = o as THREE.Mesh;
		if (!mesh.isMesh) return;
		geometries.push(mesh.geometry);
		const src = mesh.material as THREE.Material;
		replaced.add(src);
		mesh.material = materials[src.name] ?? materials.paint;
		mesh.castShadow = !LIGHT_MATERIALS.has(src.name);
	});
	for (const m of replaced) m.dispose();

	const dispose = () => {
		for (const g of geometries) g.dispose();
	};
	try {
		const bodyNode = scene.getObjectByName('body');
		if (!bodyNode) throw new Error('nœud body absent');
		const body = new THREE.Group();
		body.name = 'skin';
		body.add(bodyNode);
		const lights = scene.getObjectByName('lights');
		if (lights) body.add(lights);

		const wheels: THREE.Object3D[] = [];
		const hubs: THREE.Vector3[] = [];
		for (const w of WHEELS) {
			const node = scene.getObjectByName(`wheel_${w}`);
			if (!node) throw new Error(`roue ${w} absente`);
			hubs.push(node.position.clone());
			node.position.set(0, 0, 0);
			node.removeFromParent();
			wheels.push(node);
		}
		const anchors: Partial<Record<AnchorName, THREE.Vector3>> = {};
		for (const a of ANCHORS) {
			const node = scene.getObjectByName(`anchor_${a}`);
			if (node) anchors[a] = node.position.clone();
		}
		body.updateMatrixWorld(true);
		const box = new THREE.Box3().setFromObject(bodyNode);
		return { body, wheels, hubs, anchors, box, dispose };
	} catch (err) {
		dispose();
		throw err;
	}
}
