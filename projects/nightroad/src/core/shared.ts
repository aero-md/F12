// Uniforms partagés entre shaders, toutes zones. ÉCRITS PAR main.ts SEULEMENT, à chaque frame.
// Pour s'en servir : passer l'objet lui-même (pas une copie) dans material.uniforms ou dans
// shader.uniforms depuis onBeforeCompile, par ex. `shader.uniforms.uHeadlightPos = shared.uHeadlightPos`.
// Usage type : catadioptres et marquage rétroréfléchissants (zone route).
import { Vector3 } from 'three';

export const shared = {
	/** Secondes écoulées depuis le chargement (figé en pause). */
	uTime: { value: 0 },
	/** Milieu des deux optiques avant, monde. */
	uHeadlightPos: { value: new Vector3() },
	/** Direction d'éclairage (-Z des ancres de phares), unitaire, monde. */
	uHeadlightDir: { value: new Vector3(0, 0, -1) },
	/** 0 = codes, 1 = pleins phares. */
	uHighBeam: { value: 0 },
};
