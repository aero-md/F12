/**
 * Nearest-neighbour 32→16 downscale for the Win95 pixel-art icons.
 * Smoothing would turn hand-placed pixels into mush, so we sample, we don't average.
 */
import { deflateSync, inflateSync } from 'node:zlib';
import { readFileSync, writeFileSync } from 'node:fs';

const [, , inPath, outPath] = process.argv;

/* ── PNG decode (8-bit RGBA / RGB, non-interlaced — enough for these assets) ── */

function decodePng(buf: Buffer) {
	let pos = 8; // skip signature
	let width = 0, height = 0, colorType = 0, bitDepth = 0;
	const idat: Buffer[] = [];
	let palette: Buffer | null = null;
	let trns: Buffer | null = null;

	while (pos < buf.length) {
		const len = buf.readUInt32BE(pos);
		const type = buf.toString('ascii', pos + 4, pos + 8);
		const data = buf.subarray(pos + 8, pos + 8 + len);
		if (type === 'IHDR') {
			width = data.readUInt32BE(0);
			height = data.readUInt32BE(4);
			bitDepth = data[8];
			colorType = data[9];
		} else if (type === 'PLTE') palette = data;
		else if (type === 'tRNS') trns = data;
		else if (type === 'IDAT') idat.push(data);
		else if (type === 'IEND') break;
		pos += 12 + len;
	}

	if (bitDepth !== 8) throw new Error(`unsupported bit depth ${bitDepth}`);
	const channels = { 0: 1, 2: 3, 3: 1, 4: 2, 6: 4 }[colorType];
	if (!channels) throw new Error(`unsupported colour type ${colorType}`);

	const raw = inflateSync(Buffer.concat(idat));
	const stride = width * channels;
	const lines = Buffer.alloc(height * stride);

	// Undo the per-scanline filters
	for (let y = 0; y < height; y++) {
		const filter = raw[y * (stride + 1)];
		const src = raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1));
		for (let x = 0; x < stride; x++) {
			const a = x >= channels ? lines[y * stride + x - channels] : 0;
			const b = y > 0 ? lines[(y - 1) * stride + x] : 0;
			const c = x >= channels && y > 0 ? lines[(y - 1) * stride + x - channels] : 0;
			let v = src[x];
			if (filter === 1) v += a;
			else if (filter === 2) v += b;
			else if (filter === 3) v += (a + b) >> 1;
			else if (filter === 4) {
				const p = a + b - c;
				const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
				v += pa <= pb && pa <= pc ? a : pb <= pc ? b : c;
			}
			lines[y * stride + x] = v & 0xff;
		}
	}

	// Normalise everything to RGBA
	const rgba = Buffer.alloc(width * height * 4);
	for (let i = 0; i < width * height; i++) {
		const s = i * channels, d = i * 4;
		if (colorType === 6) { rgba[d] = lines[s]; rgba[d+1] = lines[s+1]; rgba[d+2] = lines[s+2]; rgba[d+3] = lines[s+3]; }
		else if (colorType === 2) { rgba[d] = lines[s]; rgba[d+1] = lines[s+1]; rgba[d+2] = lines[s+2]; rgba[d+3] = 255; }
		else if (colorType === 3 && palette) {
			const idx = lines[s];
			rgba[d] = palette[idx*3]; rgba[d+1] = palette[idx*3+1]; rgba[d+2] = palette[idx*3+2];
			rgba[d+3] = trns && idx < trns.length ? trns[idx] : 255;
		}
		else if (colorType === 0) { rgba[d] = rgba[d+1] = rgba[d+2] = lines[s]; rgba[d+3] = 255; }
		else if (colorType === 4) { rgba[d] = rgba[d+1] = rgba[d+2] = lines[s]; rgba[d+3] = lines[s+1]; }
	}
	return { rgba, width, height };
}

/* ── PNG encode ── */

const CRC_TABLE = (() => {
	const t = new Int32Array(256);
	for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
	return t;
})();
function crc32(b: Buffer) { let c = -1; for (const x of b) c = CRC_TABLE[(c ^ x) & 0xff] ^ (c >>> 8); return (c ^ -1) >>> 0; }
function chunk(type: string, data: Buffer) {
	const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
	const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
	const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
	return Buffer.concat([len, body, crc]);
}
function encodePng(rgba: Buffer, w: number, h: number) {
	const ihdr = Buffer.alloc(13);
	ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 6;
	const raw = Buffer.alloc(h * (w * 4 + 1));
	for (let y = 0; y < h; y++) rgba.copy(raw, y * (w * 4 + 1) + 1, y * w * 4, (y + 1) * w * 4);
	return Buffer.concat([
		Buffer.from([0x89,0x50,0x4e,0x47,0x0d,0x0a,0x1a,0x0a]),
		chunk('IHDR', ihdr), chunk('IDAT', deflateSync(raw, { level: 9 })), chunk('IEND', Buffer.alloc(0))
	]);
}

/* ── Main ── */

const { rgba, width, height } = decodePng(readFileSync(inPath));
const out = Buffer.alloc(16 * 16 * 4);
for (let y = 0; y < 16; y++) {
	for (let x = 0; x < 16; x++) {
		const sx = Math.floor((x * width) / 16);
		const sy = Math.floor((y * height) / 16);
		rgba.copy(out, (y * 16 + x) * 4, (sy * width + sx) * 4, (sy * width + sx) * 4 + 4);
	}
}
writeFileSync(outPath, encodePng(out, 16, 16));
console.log(`${inPath} (${width}x${height}) → ${outPath} (16x16)`);
