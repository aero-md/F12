/**
 * Download Win7 .ico files and extract their 16/32/48 frames as PNGs.
 *
 * Vista/Win7 icons store each size as its own frame — either an embedded PNG (usually 256px)
 * or a bottom-up BMP DIB. We take the frame that natively matches the size we want, so the
 * hand-tuned small artwork is preserved instead of being downscaled from 256px.
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

const BASE = 'https://raw.githubusercontent.com/Visnalize/resources/main/icons/win7/';
const OUT = process.argv[2] ?? '.';
const SIZES = [16, 32, 48] as const;

/** iconKey (as used by theme.svelte.ts) → source file in the Visnalize resources repo */
const ICONS: Record<string, string> = {
	about: 'Filetypes, Devices, Miscellaneous/imageres_81.ico',
	converters: 'Tasks/DxpTaskSync_50.ico',
	gameoflife: 'WMP12 Icons/WMP 12 23.ico',
	imageconvert: 'WMP12 Icons/WMP 12 24.ico',
	wallpaper: 'Default Programs/mspaint_2.ico',
	controlpanel: 'Control Panel/imageres_27.ico',
	minesweeper: 'Games/MineSweeper_111.ico',
	tetris: 'Action Center/ActionCenterCPL_6.ico',
	// Purble Place rather than the generic "?" — at 16px the blue question mark was
	// indistinguishable from the blue "i" used for About.
	pokemonquiz: 'Games/PurblePlace_102.ico',
	shutdown: 'Control Panel/powrprof_513.ico'
};

interface Frame {
	width: number;
	height: number;
	bpp: number;
	data: Buffer;
	isPng: boolean;
}

function parseIco(buf: Buffer): Frame[] {
	if (buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error('not an ICO');
	const count = buf.readUInt16LE(4);
	const frames: Frame[] = [];
	for (let i = 0; i < count; i++) {
		const e = 6 + i * 16;
		const size = buf.readUInt32LE(e + 8);
		const offset = buf.readUInt32LE(e + 12);
		const data = buf.subarray(offset, offset + size);
		frames.push({
			width: buf[e] === 0 ? 256 : buf[e],
			height: buf[e + 1] === 0 ? 256 : buf[e + 1],
			bpp: buf.readUInt16LE(e + 6),
			data,
			isPng: data.length > 8 && data.readUInt32BE(0) === 0x89504e47
		});
	}
	return frames;
}

/** Decode an icon's BMP DIB frame to straight RGBA. */
function dibToRgba(dib: Buffer, w: number, h: number): Buffer {
	const headerSize = dib.readUInt32LE(0);
	const bpp = dib.readUInt16LE(14);
	const clrUsed = dib.readUInt32LE(32);

	let paletteEntries = 0;
	if (bpp <= 8) paletteEntries = clrUsed || 1 << bpp;
	const paletteOffset = headerSize;
	const xorOffset = paletteOffset + paletteEntries * 4;

	const xorRowSize = Math.floor((bpp * w + 31) / 32) * 4;
	const andOffset = xorOffset + xorRowSize * h;
	const andRowSize = Math.floor((w + 31) / 32) * 4;
	const hasAndMask = andOffset + andRowSize * h <= dib.length;

	const out = Buffer.alloc(w * h * 4);
	let sawAlpha = false;

	for (let y = 0; y < h; y++) {
		const srcY = h - 1 - y; // DIB rows are bottom-up
		for (let x = 0; x < w; x++) {
			let r = 0, g = 0, b = 0, a = 255;

			if (bpp === 32) {
				const p = xorOffset + srcY * xorRowSize + x * 4;
				b = dib[p]; g = dib[p + 1]; r = dib[p + 2]; a = dib[p + 3];
				if (a !== 0) sawAlpha = true;
			} else if (bpp === 24) {
				const p = xorOffset + srcY * xorRowSize + x * 3;
				b = dib[p]; g = dib[p + 1]; r = dib[p + 2];
			} else {
				// Palettised: 8, 4 or 1 bit per pixel
				const bitPos = x * bpp;
				const byte = dib[xorOffset + srcY * xorRowSize + (bitPos >> 3)];
				const shift = 8 - bpp - (bitPos & 7);
				const idx = (byte >> shift) & ((1 << bpp) - 1);
				const p = paletteOffset + idx * 4;
				b = dib[p]; g = dib[p + 1]; r = dib[p + 2];
			}

			const o = (y * w + x) * 4;
			out[o] = r; out[o + 1] = g; out[o + 2] = b; out[o + 3] = a;
		}
	}

	// 24bpp and legacy 32bpp icons carry transparency in the 1-bit AND mask instead
	if ((bpp !== 32 || !sawAlpha) && hasAndMask) {
		for (let y = 0; y < h; y++) {
			const srcY = h - 1 - y;
			for (let x = 0; x < w; x++) {
				const byte = dib[andOffset + srcY * andRowSize + (x >> 3)];
				const transparent = (byte >> (7 - (x & 7))) & 1;
				out[(y * w + x) * 4 + 3] = transparent ? 0 : 255;
			}
		}
	}

	return out;
}

/** Box-filter downscale, used only when an icon has no frame at the size we need. */
function downscale(rgba: Buffer, from: number, to: number): Buffer {
	const factor = from / to;
	const out = Buffer.alloc(to * to * 4);
	for (let y = 0; y < to; y++) {
		for (let x = 0; x < to; x++) {
			let r = 0, g = 0, b = 0, a = 0, n = 0;
			for (let sy = Math.floor(y * factor); sy < Math.floor((y + 1) * factor); sy++) {
				for (let sx = Math.floor(x * factor); sx < Math.floor((x + 1) * factor); sx++) {
					const p = (sy * from + sx) * 4;
					const alpha = rgba[p + 3];
					// Weight colour by alpha so transparent pixels don't bleed dark edges
					r += rgba[p] * alpha; g += rgba[p + 1] * alpha; b += rgba[p + 2] * alpha;
					a += alpha;
					n++;
				}
			}
			const o = (y * to + x) * 4;
			if (a > 0) {
				out[o] = Math.round(r / a); out[o + 1] = Math.round(g / a); out[o + 2] = Math.round(b / a);
			}
			out[o + 3] = Math.round(a / n);
		}
	}
	return out;
}

/* ── Minimal PNG encoder (RGBA, no interlace) ─────────────────── */

const CRC_TABLE = (() => {
	const t = new Int32Array(256);
	for (let n = 0; n < 256; n++) {
		let c = n;
		for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
		t[n] = c;
	}
	return t;
})();

function crc32(buf: Buffer): number {
	let c = -1;
	for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
	return (c ^ -1) >>> 0;
}

function chunk(type: string, data: Buffer): Buffer {
	const len = Buffer.alloc(4);
	len.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4);
	crc.writeUInt32BE(crc32(body));
	return Buffer.concat([len, body, crc]);
}

function encodePng(rgba: Buffer, w: number, h: number): Buffer {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0);
	ihdr.writeUInt32BE(h, 4);
	ihdr[8] = 8;  // bit depth
	ihdr[9] = 6;  // colour type: RGBA
	// 10..12 = compression / filter / interlace, all 0

	// One filter byte (0 = None) per scanline
	const raw = Buffer.alloc(h * (w * 4 + 1));
	for (let y = 0; y < h; y++) {
		raw[y * (w * 4 + 1)] = 0;
		rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
	}

	return Buffer.concat([
		Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
		chunk('IHDR', ihdr),
		chunk('IDAT', deflateSync(raw, { level: 9 })),
		chunk('IEND', Buffer.alloc(0))
	]);
}

/* ── Main ─────────────────────────────────────────────────────── */

mkdirSync(OUT, { recursive: true });

for (const [key, path] of Object.entries(ICONS)) {
	const url = BASE + path.split('/').map(encodeURIComponent).join('/');
	const res = await fetch(url);
	if (!res.ok) {
		console.log(`${key.padEnd(14)} HTTP ${res.status} — ${path}`);
		continue;
	}
	const frames = parseIco(Buffer.from(await res.arrayBuffer()));
	const available = frames.map((f) => `${f.width}@${f.bpp}${f.isPng ? 'png' : ''}`).join(' ');

	const written: string[] = [];
	for (const size of SIZES) {
		// Prefer the deepest exact-size frame; skip PNG frames (only used for 256px here)
		const match = frames
			.filter((f) => f.width === size && f.height === size && !f.isPng)
			.sort((a, b) => b.bpp - a.bpp)[0];

		if (match) {
			const rgba = dibToRgba(match.data, size, size);
			writeFileSync(join(OUT, `${key}_${size}.png`), encodePng(rgba, size, size));
			written.push(`${size}:ok`);
			continue;
		}

		// No native frame at this size — downscale from the smallest larger one
		const larger = frames
			.filter((f) => f.width > size && !f.isPng && f.bpp === 32)
			.sort((a, b) => a.width - b.width)[0];
		if (!larger) {
			written.push(`${size}:MISSING`);
			continue;
		}
		const rgba = downscale(dibToRgba(larger.data, larger.width, larger.height), larger.width, size);
		writeFileSync(join(OUT, `${key}_${size}.png`), encodePng(rgba, size, size));
		written.push(`${size}:scaled from ${larger.width}`);
	}
	console.log(`${key.padEnd(14)} [${available}] → ${written.join(' ')}`);
}
