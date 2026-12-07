// Écriture GLB minimale (glTF 2.0 binaire) : maillages indexés, positions seules, matériaux PBR
// nommés, nœuds avec translation. Suffisant pour GLTFLoader, sans dépendance.

export interface GlbPrimitive {
	positions: Float32Array;
	indices: Uint32Array;
	material: number;
}

export interface GlbMaterial {
	name: string;
	/** sRGB 0xRRGGBB, converti en linéaire pour baseColorFactor. */
	color: number;
	metallic?: number;
	roughness?: number;
	emissive?: number;
}

export interface GlbNode {
	name: string;
	mesh?: number;
	translation?: [number, number, number];
	children?: number[];
}

export interface GlbDocument {
	materials: GlbMaterial[];
	meshes: { name: string; primitives: GlbPrimitive[] }[];
	nodes: GlbNode[];
	/** Nœuds racine de la scène. */
	roots: number[];
}

const srgbToLinear = (c: number) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const rgb = (hex: number): [number, number, number] => [
	srgbToLinear(((hex >> 16) & 255) / 255),
	srgbToLinear(((hex >> 8) & 255) / 255),
	srgbToLinear((hex & 255) / 255),
];

export function writeGlb(doc: GlbDocument): Uint8Array {
	const chunks: Uint8Array[] = [];
	let byteLength = 0;
	const bufferViews: object[] = [];
	const accessors: object[] = [];
	const pushView = (data: Uint8Array, target: number) => {
		const pad = (4 - (byteLength % 4)) % 4;
		if (pad) {
			chunks.push(new Uint8Array(pad));
			byteLength += pad;
		}
		bufferViews.push({ buffer: 0, byteOffset: byteLength, byteLength: data.byteLength, target });
		chunks.push(data);
		byteLength += data.byteLength;
		return bufferViews.length - 1;
	};

	const meshes = doc.meshes.map((m) => ({
		name: m.name,
		primitives: m.primitives.map((p) => {
			const n = p.positions.length / 3;
			const min = [Infinity, Infinity, Infinity];
			const max = [-Infinity, -Infinity, -Infinity];
			for (let i = 0; i < n; i++) {
				for (let k = 0; k < 3; k++) {
					const v = p.positions[i * 3 + k];
					if (v < min[k]) min[k] = v;
					if (v > max[k]) max[k] = v;
				}
			}
			const posView = pushView(new Uint8Array(p.positions.buffer, p.positions.byteOffset, p.positions.byteLength), 34962);
			accessors.push({ bufferView: posView, componentType: 5126, count: n, type: 'VEC3', min, max });
			const posAcc = accessors.length - 1;
			const small = n < 65536;
			const idx = small ? Uint16Array.from(p.indices) : p.indices;
			const idxView = pushView(new Uint8Array(idx.buffer, idx.byteOffset, idx.byteLength), 34963);
			accessors.push({ bufferView: idxView, componentType: small ? 5123 : 5125, count: p.indices.length, type: 'SCALAR' });
			return { attributes: { POSITION: posAcc }, indices: accessors.length - 1, material: p.material, mode: 4 };
		}),
	}));

	const json = {
		asset: { version: '2.0', generator: 'nightroad scripts/models' },
		scene: 0,
		scenes: [{ nodes: doc.roots }],
		nodes: doc.nodes.map((n) => {
			const o: Record<string, unknown> = { name: n.name };
			if (n.mesh !== undefined) o.mesh = n.mesh;
			if (n.translation) o.translation = n.translation;
			if (n.children?.length) o.children = n.children;
			return o;
		}),
		meshes,
		materials: doc.materials.map((m) => ({
			name: m.name,
			pbrMetallicRoughness: { baseColorFactor: [...rgb(m.color), 1], metallicFactor: m.metallic ?? 0, roughnessFactor: m.roughness ?? 0.8 },
			...(m.emissive !== undefined ? { emissiveFactor: rgb(m.emissive) } : {}),
		})),
		accessors,
		bufferViews,
		buffers: [{ byteLength: Math.ceil(byteLength / 4) * 4 }],
	};

	const enc = new TextEncoder();
	let jsonBytes = enc.encode(JSON.stringify(json));
	const jsonPad = (4 - (jsonBytes.byteLength % 4)) % 4;
	if (jsonPad) {
		const padded = new Uint8Array(jsonBytes.byteLength + jsonPad).fill(0x20);
		padded.set(jsonBytes);
		jsonBytes = padded;
	}
	const binLength = Math.ceil(byteLength / 4) * 4;
	const total = 12 + 8 + jsonBytes.byteLength + 8 + binLength;
	const out = new Uint8Array(total);
	const dv = new DataView(out.buffer);
	dv.setUint32(0, 0x46546c67, true); // glTF
	dv.setUint32(4, 2, true);
	dv.setUint32(8, total, true);
	dv.setUint32(12, jsonBytes.byteLength, true);
	dv.setUint32(16, 0x4e4f534a, true); // JSON
	out.set(jsonBytes, 20);
	let o = 20 + jsonBytes.byteLength;
	dv.setUint32(o, binLength, true);
	dv.setUint32(o + 4, 0x004e4942, true); // BIN
	o += 8;
	for (const c of chunks) {
		out.set(c, o);
		o += c.byteLength;
	}
	return out;
}
