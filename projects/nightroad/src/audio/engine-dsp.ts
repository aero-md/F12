/**
 * Synthèse moteur. Modèle « impulsions + résonateurs », un caractère par architecture :
 *
 *   allumages (cylindres/2 par tour, rpm/60 × cyl/2 Hz) → impulsion de pression (bi-exponentielle) par
 *   cylindre, légèrement inégale d'un cylindre à l'autre et d'un cycle à l'autre
 *   → ligne d'échappement (deux guides d'onde à retard) → caisse (passe-bas résonant) + grave
 *   + admission (passe-bande) + bruit de combustion → saturation douce → anti-continu
 *   + turbo (sifflement, souffle, décharge) après la saturation.
 *
 * Caractères (`configure`) :
 * - 0 = 4 en ligne (B16 VTEC) : l'existant. `vtec` raidit les impulsions et fait hurler l'admission.
 * - 1 = 6 en ligne (S50) : impulsions plus longues (lisse), ligne plus longue (grave), deux
 *   collecteurs 3-en-1 très légèrement déséquilibrés (ordre 1,5 discret : plein), admission à
 *   papillons individuels et résonances métalliques qui montent dans les tours (`metal`).
 * - 2 = flat-6 : les deux bancs alternent avec un décalage de temps et d'amplitude (chemins
 *   d'échappement inégaux) → fort ordre 1,5, le « borborygme » (`burble`), plus marqué au ralenti.
 * Turbo (`turbo` = 1) : la pression `boost` (modélisée côté hôte, voir mix.ts) étouffe un peu
 * l'échappement, fait siffler (fréquence ∝ pression) et souffler le compresseur ; `dumpSeq` qui
 * change déclenche une décharge « pssh » d'amplitude `dumpAmt`.
 *
 * ⚠ Classes AUTONOMES : elles sont sérialisées avec `toString()` dans le module de l'AudioWorklet.
 * Aucune référence hors de la classe (ni import, ni constante de module, ni fonction utilitaire).
 * EngineBank reçoit la classe EngineDsp en argument pour la même raison.
 */

/** Cibles de l'instant, posées par l'hôte à chaque bloc. Les booléens sont des 0/1. */
export interface EngineParams {
	/** 0 tant que l'hôte n'a rien posé : le banc reste muet et n'a pas encore choisi de moteur. */
	ready: number;
	rpm: number;
	load: number;
	vtec: number;
	limiter: number;
	idleRpm: number;
	redlineRpm: number;
	cylinders: number;
	flat: number;
	turbo: number;
	/** Pression de suralimentation 0..1. */
	boost: number;
	/** Compteur de décharges : chaque changement déclenche un « pssh ». */
	dumpSeq: number;
	dumpAmt: number;
	/* Dosages (registerTune), 1 = réglage d'origine. */
	level: number;
	bright: number;
	bass: number;
	metal: number;
	burble: number;
	whistle: number;
	pssh: number;
}

export class EngineDsp {
	sr: number;

	/* Architecture (configure). */
	kind = 0;
	cylN = 4;
	turbo = 0;
	key = -1;
	fireMul = 2;
	tauK = 0.45;
	tauMax = 0.0036;
	/** Irrégularité du moment d'allumage (1 = 4 cylindres d'origine). */
	thrJit = 1;
	/** Réflexion en bout de ligne longue : plus faible = moins de creux en peigne, plus lisse. */
	fb1 = 0.5;
	cylGain = new Float64Array(16);

	/* Paramètres lissés par échantillon. */
	rpm = 800;
	load = 0;
	vtec = 0;
	boost = 0;
	level = 1;

	/* Plage de régime de la voiture courante (ralenti, rupteur) : le timbre se répartit dessus. */
	idleRpm = 800;
	redRpm = 8200;

	/* Cycle moteur. */
	pos = 0;
	thr = 1;
	cyl = 0;
	wob = 0;
	wobTarget = 0;

	/* Rupteur : coupure d'injection par à-coups. */
	limT = 0;
	cut = false;

	/* Générateur d'impulsions. */
	e1 = 0;
	e2 = 0;
	d1 = 0.99;
	d2 = 0.9;
	hpX = 0;
	hpY = 0;

	/* Guides d'onde d'échappement (tampons à la taille max, longueur utile selon le moteur). */
	buf1: Float32Array;
	len1 = 8;
	w1 = 0;
	lp1 = 0;
	buf2: Float32Array;
	len2 = 8;
	w2 = 0;
	lp2 = 0;

	/* Biquads : coefficients [b0, b1, b2, a1, a2] et états [x1, x2, y1, y2]. */
	cBody = new Float64Array(5);
	sBody = new Float64Array(4);
	cIn = new Float64Array(5);
	sIn = new Float64Array(4);
	cNz = new Float64Array(5);
	sNz = new Float64Array(4);
	cSub = new Float64Array(5);
	sSub = new Float64Array(4);
	cM1 = new Float64Array(5);
	sM1 = new Float64Array(4);
	cM2 = new Float64Array(5);
	sM2 = new Float64Array(4);
	cWh = new Float64Array(5);
	sWh = new Float64Array(4);
	cPs = new Float64Array(5);
	sPs = new Float64Array(4);

	/* Mélange, recalculé par bloc. */
	intakeAmt = 0;
	raspAmt = 0;
	subAmt = 0;
	metalAmt = 0;
	drive = 1;
	driveNorm = 1;
	skew = 0;
	bankAmp = 0;
	ampJit = 0.12;
	/** Flat-6 : irrégularité d'un cycle complet à l'autre (borborygme). */
	lopeAmt = 0;
	lope = 1;
	whistleAmt = 0;
	whooshAmt = 0;
	whistleInc = 0;

	/* Turbo : oscillateur du sifflement, enveloppe de décharge. */
	wPh = 0;
	vibPh = 0;
	psE = 0;
	psA = 0;
	psLvl = 1;
	lastSeq = 0;

	/* Anti-continu de sortie. */
	dcX = 0;
	dcY = 0;
	rHp: number;

	seed = 0x2f6b1d3;

	constructor(sampleRate: number) {
		this.sr = sampleRate;
		// Ligne la plus longue prévue : résonance à 40 Hz.
		this.buf1 = new Float32Array(Math.max(8, Math.round(sampleRate / (2 * 40))) + 1);
		this.buf2 = new Float32Array(Math.max(8, Math.round(sampleRate / (2 * 150))) + 1);
		this.rHp = 1 - (2 * Math.PI * 22) / sampleRate;
		this.biquad(this.cNz, 1, 2300, 0.7);
		this.configure(4, 0, 0);
	}

	/** Aléa uniforme 0..1 (xorshift32), sans allocation. */
	rand(): number {
		let x = this.seed | 0;
		x ^= x << 13;
		x ^= x >>> 17;
		x ^= x << 5;
		this.seed = x;
		return (x >>> 0) / 4294967296;
	}

	sstep(a: number, b: number, x: number): number {
		const t = Math.min(1, Math.max(0, (x - a) / (b - a)));
		return t * t * (3 - 2 * t);
	}

	/** kind 0 = passe-bas, 1 = passe-bande (gain 0 dB au centre). Formules du RBJ Cookbook. */
	biquad(c: Float64Array, kind: number, f: number, q: number): void {
		const w = (2 * Math.PI * Math.min(f, this.sr * 0.45)) / this.sr;
		const cw = Math.cos(w);
		const alpha = Math.sin(w) / (2 * q);
		const a0 = 1 + alpha;
		if (kind === 0) {
			c[0] = (1 - cw) / 2 / a0;
			c[1] = (1 - cw) / a0;
			c[2] = c[0];
		} else {
			c[0] = alpha / a0;
			c[1] = 0;
			c[2] = -alpha / a0;
		}
		c[3] = (-2 * cw) / a0;
		c[4] = (1 - alpha) / a0;
	}

	/** Un pas de biquad (forme directe I). */
	bq(c: Float64Array, s: Float64Array, x: number): number {
		const y = c[0] * x + c[1] * s[0] + c[2] * s[1] - c[3] * s[2] - c[4] * s[3];
		s[1] = s[0];
		s[0] = x;
		s[3] = s[2];
		s[2] = y;
		return y;
	}

	/** Choisit le caractère selon l'architecture. Aucune allocation. */
	configure(cylinders: number, flat: number, turbo: number): void {
		const cyl = Math.max(2, Math.min(16, Math.round(cylinders) || 4));
		const isFlat = flat > 0.5 ? 1 : 0;
		const tb = turbo > 0.5 ? 1 : 0;
		this.cylN = cyl;
		this.turbo = tb;
		this.kind = isFlat ? 2 : cyl >= 6 ? 1 : 0;
		this.key = cyl * 4 + isFlat * 2 + tb;
		this.fireMul = cyl / 2;
		const k = this.kind;
		// Ligne longue (résonances impaires) et collecteur court, Hz.
		const f1 = k === 0 ? 72 : k === 1 ? 56 : 64;
		const f2 = k === 0 ? 380 : k === 1 ? 310 : 250;
		this.len1 = Math.min(this.buf1.length, Math.max(8, Math.round(this.sr / (2 * f1))));
		this.len2 = Math.min(this.buf2.length, Math.max(8, Math.round(this.sr / (2 * f2))));
		// Durée d'une impulsion, en part de l'intervalle d'allumage : plus longue = plus lisse.
		this.tauK = k === 0 ? 0.45 : k === 1 ? 0.62 : 0.5;
		this.tauMax = k === 0 ? 0.0036 : k === 1 ? 0.0042 : 0.004;
		this.thrJit = k === 0 ? 1 : k === 1 ? 0.45 : 1.2;
		this.fb1 = k === 1 ? 0.32 : 0.5;
		// Inégalités fixes d'un cylindre à l'autre.
		const g = this.cylGain;
		if (k === 0) {
			g[0] = 1;
			g[1] = 0.93;
			g[2] = 1.05;
			g[3] = 0.97;
			for (let i = 4; i < 16; i++) g[i] = 1;
		} else {
			const spread = k === 1 ? 0.035 : 0.07;
			let s = 0x51ed27 + cyl * 977 + isFlat * 31;
			for (let i = 0; i < 16; i++) {
				s ^= s << 13;
				s ^= s >>> 17;
				s ^= s << 5;
				g[i] = 1 + ((s >>> 0) / 4294967296 - 0.5) * spread;
			}
		}
		this.biquad(this.cSub, 0, k === 0 ? 95 : k === 1 ? 72 : 85, 1.1);
		this.biquad(this.cM1, 1, 2350, 7);
	}

	/** Repart à neuf sur les cibles données (tampons vidés, valeurs lissées posées). Aucune allocation. */
	reset(p: EngineParams): void {
		this.configure(p.cylinders, p.flat, p.turbo);
		this.rpm = Math.max(0, p.rpm);
		this.load = p.load;
		this.vtec = p.vtec;
		this.boost = p.boost;
		this.level = p.level;
		if (p.idleRpm > 0) this.idleRpm = p.idleRpm;
		if (p.redlineRpm > this.idleRpm) this.redRpm = p.redlineRpm;
		this.pos = 0;
		this.thr = 1;
		this.cyl = 0;
		this.wob = 0;
		this.wobTarget = 0;
		this.limT = 0;
		this.cut = false;
		this.e1 = this.e2 = this.hpX = this.hpY = 0;
		this.buf1.fill(0);
		this.buf2.fill(0);
		this.w1 = this.w2 = 0;
		this.lp1 = this.lp2 = 0;
		this.sBody.fill(0);
		this.sIn.fill(0);
		this.sNz.fill(0);
		this.sSub.fill(0);
		this.sM1.fill(0);
		this.sM2.fill(0);
		this.sWh.fill(0);
		this.sPs.fill(0);
		this.psE = this.psA = 0;
		this.lastSeq = p.dumpSeq;
		this.dcX = this.dcY = 0;
	}

	/** Coefficients dépendant du régime, de la charge et des dosages : une fois par bloc de rendu. */
	block(p: EngineParams): void {
		const rpm = this.rpm;
		const load = this.load;
		const vtec = this.vtec;
		const boost = this.boost;
		const k = this.kind;
		const n = Math.min(1, Math.max(0, (rpm - this.idleRpm) / Math.max(500, this.redRpm - this.idleRpm)));
		const idleness = 1 - this.sstep(0, 0.3, n);
		const bright = Math.max(0.2, p.bright);
		const fire = (Math.max(rpm, 100) / 60) * this.fireMul;
		const interval = 1 / fire;
		let tauD = Math.min(this.tauK * interval, this.tauMax) * (1 - 0.22 * load) + 0.00028;
		if (k === 0) tauD = Math.min(0.45 * interval, 0.0036) * (1 - 0.22 * load) * (1 - 0.3 * vtec) + 0.00028;
		this.d1 = Math.exp(-1 / (tauD * this.sr));
		this.d2 = Math.exp(-1 / (0.00022 * this.sr));

		let bodyF: number;
		this.metalAmt = 0;
		this.skew = 0;
		this.bankAmp = 0;
		this.ampJit = 0.12;
		this.lopeAmt = 0;
		if (k === 0) {
			bodyF = 620 + 950 * n * (0.35 + 0.65 * load) + 1700 * vtec * (0.3 + 0.7 * load);
			this.biquad(this.cBody, 0, bodyF * bright, 0.78 + 0.8 * vtec);
			this.biquad(this.cIn, 1, 300 + 0.115 * rpm, 2.1 + 1.2 * vtec);
			this.intakeAmt = (0.1 + 0.32 * load) * (0.3 + 0.7 * n) + 0.95 * vtec * (0.35 + 0.65 * load);
			this.raspAmt = (0.04 + 0.2 * load * n + 0.16 * vtec) * bright;
			this.drive = 1.1 + 1.3 * load + 1.6 * vtec * load;
			this.subAmt = 0.25 * p.bass * (1 - 0.6 * n);
		} else if (k === 1) {
			// 6 en ligne : rond en bas, la caisse s'ouvre et l'admission chante en montant.
			bodyF = 540 + 1250 * n * n * (0.3 + 0.7 * load) + 250 * n;
			this.biquad(this.cBody, 0, bodyF * bright, 0.72 + 0.25 * n);
			this.biquad(this.cIn, 1, 240 + 0.14 * rpm, 2.8);
			const rise = this.sstep(0.35, 0.95, n);
			this.intakeAmt = (0.1 + 0.32 * load) * (0.3 + 0.7 * n) + 0.35 * rise * load;
			this.raspAmt = (0.018 + 0.06 * load * n) * bright;
			this.drive = 1.05 + 1.05 * load;
			this.subAmt = 0.85 * p.bass * (1 - 0.65 * n);
			this.metalAmt = p.metal * rise * (0.3 + 0.7 * load);
			this.biquad(this.cM2, 1, fire * 5, 5);
			this.bankAmp = 0.05;
			this.ampJit = 0.04;
		} else {
			// Flat-6 : bancs inégaux (borborygme), surtout au ralenti et à bas régime.
			const burble = Math.max(0, p.burble);
			const low = 1 - this.sstep(0.05, 0.6, n);
			bodyF = 500 + 900 * n * (0.35 + 0.65 * load);
			if (this.turbo) bodyF *= 1 - 0.12 * boost;
			this.biquad(this.cBody, 0, bodyF * bright, 0.95);
			this.biquad(this.cIn, 1, 220 + 0.09 * rpm, 2);
			this.intakeAmt = (0.06 + 0.18 * load) * (0.3 + 0.7 * n);
			this.raspAmt = (0.05 + 0.12 * load * n) * bright * (this.turbo ? 0.7 : 1);
			this.drive = 1.2 + 1.1 * load + (this.turbo ? 0.5 * boost * load : 0);
			this.subAmt = 0.55 * p.bass * (1 - 0.5 * n);
			this.skew = Math.min(0.4, burble * (0.05 + 0.13 * low + 0.05 * idleness));
			this.bankAmp = Math.min(0.6, burble * (0.1 + 0.16 * low));
			this.ampJit = 0.1 + burble * 0.3 * low;
			this.lopeAmt = Math.min(0.8, burble * 0.4 * low);
		}
		this.driveNorm = 1 / Math.tanh(this.drive * 0.9);

		// Turbo : sifflement (fréquence ∝ pression), souffle du compresseur, décharge.
		if (this.turbo) {
			const fW = 1900 + 4600 * Math.pow(Math.max(0, boost), 0.8);
			this.whistleInc = (2 * Math.PI * fW) / this.sr;
			this.whistleAmt = 0.05 * p.whistle * boost * (0.3 + 0.7 * load);
			this.whooshAmt = 0.09 * p.whistle * boost * (0.25 + 0.75 * n) * (0.4 + 0.6 * load);
			this.biquad(this.cWh, 1, 1300 + 2600 * boost, 1.3);
			this.biquad(this.cPs, 1, 2000 + 3200 * this.psE, 0.85);
			this.psLvl = 0.42 * p.pssh;
		} else {
			this.whistleAmt = 0;
			this.whooshAmt = 0;
		}
	}

	/** Remplit `out[0..n)` d'après les cibles `p`. Aucune allocation. */
	process(out: Float32Array, n: number, p: EngineParams): void {
		const sr = this.sr;
		if (p.idleRpm > 0) this.idleRpm = p.idleRpm;
		if (p.redlineRpm > this.idleRpm) this.redRpm = p.redlineRpm;
		const kR = 1 - Math.exp(-1 / (0.018 * sr));
		const kL = 1 - Math.exp(-1 / (0.03 * sr));
		const kV = 1 - Math.exp(-1 / (0.05 * sr));
		const kB = 1 - Math.exp(-1 / (0.04 * sr));
		const kA = 1 - Math.exp(-1 / (0.004 * sr));
		const dPs = Math.exp(-1 / (0.22 * sr));
		const cB = this.cBody;
		const sB = this.sBody;
		const buf1 = this.buf1;
		const buf2 = this.buf2;
		const len1 = this.len1;
		const len2 = this.len2;
		const limiting = p.limiter > 0.5;
		const target = p.rpm > 0 ? p.rpm : 0;
		const loadT = p.load;
		const vtecT = this.kind === 0 ? p.vtec : 0;
		const boostT = this.turbo ? Math.min(1, Math.max(0, p.boost)) : 0;
		const levelT = Math.max(0, p.level);
		const fireMul = this.fireMul;
		const cylN = this.cylN;
		const turbo = this.turbo;

		if (p.dumpSeq !== this.lastSeq) {
			this.lastSeq = p.dumpSeq;
			if (turbo && p.dumpAmt > 0.02) this.psE = Math.max(this.psE, Math.min(1, p.dumpAmt));
		}

		this.block(p);
		const subAmt = this.subAmt;
		const metalAmt = this.metalAmt;
		const whistleAmt = this.whistleAmt;
		const whooshAmt = this.whooshAmt;
		const vibInc = (2 * Math.PI * 4.3) / sr;

		for (let i = 0; i < n; i++) {
			this.rpm += (target - this.rpm) * kR;
			this.load += (loadT - this.load) * kL;
			this.vtec += (vtecT - this.vtec) * kV;
			this.boost += (boostT - this.boost) * kB;
			this.level += (levelT - this.level) * kV;

			// Rupteur : ~55 ms d'injection, ~40 ms de coupure, tant qu'on reste dessus.
			if (limiting) {
				this.limT += 1 / sr;
				const period = this.cut ? 0.04 : 0.055;
				if (this.limT >= period) {
					this.limT = 0;
					this.cut = !this.cut;
				}
			} else if (this.cut || this.limT) {
				this.cut = false;
				this.limT = 0;
			}

			// Ralenti vivant : petite dérive aléatoire du régime, renouvelée à chaque allumage.
			this.wob += (this.wobTarget - this.wob) * 0.0004;
			const rpmEff = this.rpm * (1 + this.wob) * (this.cut ? 0.972 : 1);
			this.pos += (rpmEff * fireMul) / 60 / sr;

			if (this.pos >= this.thr) {
				this.pos -= this.thr;
				const r = this.rand();
				// Allumage suivant légèrement décalé (plus irrégulier au ralenti).
				const idle = 1 - Math.min(1, Math.max(0, (this.rpm - this.idleRpm) / 2500));
				this.cyl = (this.cyl + 1) % cylN;
				const odd = this.cyl & 1;
				if (this.cyl === 0) this.lope = this.lopeAmt > 0 ? 1 + (this.rand() - 0.5) * this.lopeAmt : 1;
				// Bancs alternés : intervalle long puis court (flat-6), amplitude inégale.
				this.thr = 1 + (r - 0.5) * (0.018 + 0.05 * idle) * this.thrJit + (odd ? this.skew : -this.skew);
				const bank = odd ? 1 - this.bankAmp : 1;
				const jitter = 1 + (this.rand() - 0.5) * this.ampJit;
				let a = (0.34 + 0.66 * this.load) * this.cylGain[this.cyl] * bank * jitter * this.lope;
				if (this.cut) a *= 0.1;
				this.e1 += a;
				this.e2 += a;
				this.wobTarget = (this.rand() - 0.5) * (0.004 + 0.016 * idle);
			}

			this.e1 *= this.d1;
			this.e2 *= this.d2;
			const pulse = this.e1 - this.e2;

			// Anti-continu sur le train d'impulsions (toutes positives).
			const hp = pulse - this.hpX + this.rHp * this.hpY;
			this.hpX = pulse;
			this.hpY = hp;

			const noise = this.rand() * 2 - 1;
			const burst = noise * this.e1 * (this.cut ? 0.3 : 1);

			// Échappement : y = x - g·LP(y[n-D]) (réflexion inversée en bout de tube ouvert).
			const x = hp + burst * 0.25;
			const r1 = buf1[this.w1];
			this.lp1 += (r1 - this.lp1) * 0.42;
			const y1 = x - this.fb1 * this.lp1;
			buf1[this.w1] = y1;
			if (++this.w1 >= len1) this.w1 = 0;
			const r2 = buf2[this.w2];
			this.lp2 += (r2 - this.lp2) * 0.6;
			const y2 = y1 + 0.32 * this.lp2;
			buf2[this.w2] = y2;
			if (++this.w2 >= len2) this.w2 = 0;

			// Caisse : passe-bas résonant ; grave : passe-bas étroit de l'échappement.
			const body = cB[0] * y2 + cB[1] * sB[0] + cB[2] * sB[1] - cB[3] * sB[2] - cB[4] * sB[3];
			sB[1] = sB[0];
			sB[0] = y2;
			sB[3] = sB[2];
			sB[2] = body;
			const sub = this.bq(this.cSub, this.sSub, y2);

			// Admission : passe-bande sur les impulsions, souffle compris.
			const intake = this.bq(this.cIn, this.sIn, hp + burst * 0.5);
			// Râpe de combustion.
			const rasp = this.bq(this.cNz, this.sNz, burst);

			let mix = body + sub * subAmt + intake * this.intakeAmt * 2.2 + rasp * this.raspAmt * 3;
			if (metalAmt > 0) mix += (this.bq(this.cM1, this.sM1, hp) * 3 + this.bq(this.cM2, this.sM2, hp) * 4.5) * metalAmt;
			const sat = Math.tanh(mix * this.drive) * this.driveNorm;

			const dc = sat - this.dcX + this.rHp * this.dcY;
			this.dcX = sat;
			this.dcY = dc;
			let y = dc * 0.42;

			if (turbo) {
				this.vibPh += vibInc;
				if (this.vibPh > 6.283185307179586) this.vibPh -= 6.283185307179586;
				this.wPh += this.whistleInc * (1 + 0.004 * Math.sin(this.vibPh));
				if (this.wPh > 6.283185307179586) this.wPh -= 6.283185307179586;
				const air = this.rand() * 2 - 1;
				y += (Math.sin(this.wPh) + 0.3 * Math.sin(2 * this.wPh)) * whistleAmt;
				y += this.bq(this.cWh, this.sWh, air) * whooshAmt;
				if (this.psE > 1e-4) {
					this.psA += (1 - this.psA) * kA;
					this.psE *= dPs;
					y += this.bq(this.cPs, this.sPs, air) * this.psE * this.psA * this.psLvl * 2.2;
				} else if (this.psA) {
					this.psA = 0;
					this.psE = 0;
				}
			}

			y *= this.level;
			// Garde-fou doux au-delà de 0,8 (dosages poussés à fond).
			const a = Math.abs(y);
			if (a > 0.8) y = Math.sign(y) * (0.8 + 0.15 * Math.tanh((a - 0.8) / 0.15));
			out[i] = y;
		}
	}
}

/**
 * Deux moteurs en parallèle pour changer d'architecture en pleine partie : quand le couple
 * (cylindres, disposition, turbo) change, le moteur sortant garde ses dernières cibles et s'efface
 * pendant que le nouveau, parti directement à son régime, monte (fondu à puissance constante).
 * Un changement pendant un fondu attend la fin de celui-ci.
 */
export class EngineBank {
	a: EngineDsp;
	b: EngineDsp;
	cur: EngineDsp;
	old: EngineDsp;
	/** Dernières cibles du moteur courant. */
	last: EngineParams;
	/** Cibles figées du moteur sortant pendant un fondu. */
	frozen: EngineParams;
	keys: string[];
	scratch: Float32Array;
	fadeLen: number;
	fadePos = -1;
	started = false;

	constructor(sampleRate: number, Dsp: typeof EngineDsp, fadeSeconds = 0.45) {
		this.a = new Dsp(sampleRate);
		this.b = new Dsp(sampleRate);
		this.cur = this.a;
		this.old = this.b;
		this.frozen = {
			ready: 0,
			rpm: 800,
			load: 0,
			vtec: 0,
			limiter: 0,
			idleRpm: 800,
			redlineRpm: 8200,
			cylinders: 4,
			flat: 0,
			turbo: 0,
			boost: 0,
			dumpSeq: 0,
			dumpAmt: 0,
			level: 1,
			bright: 1,
			bass: 1,
			metal: 1,
			burble: 1,
			whistle: 1,
			pssh: 1,
		};
		this.keys = Object.keys(this.frozen);
		this.last = { ...this.frozen };
		this.scratch = new Float32Array(4096);
		this.fadeLen = Math.max(1, Math.round(fadeSeconds * sampleRate));
	}

	copy(from: EngineParams, to: EngineParams): void {
		const f = from as unknown as Record<string, number>;
		const t = to as unknown as Record<string, number>;
		const ks = this.keys;
		for (let i = 0; i < ks.length; i++) t[ks[i]] = f[ks[i]];
	}

	get fading(): boolean {
		return this.fadePos >= 0;
	}

	process(out: Float32Array, n: number, p: EngineParams): void {
		const cylN = Math.max(2, Math.min(16, Math.round(p.cylinders) || 4));
		const key = cylN * 4 + (p.flat > 0.5 ? 2 : 0) + (p.turbo > 0.5 ? 1 : 0);
		if (!this.started) {
			if (!(p.ready > 0.5)) {
				out.fill(0, 0, n);
				return;
			}
			this.started = true;
			this.cur.reset(p);
		} else if (this.fadePos < 0 && key !== this.cur.key) {
			const prev = this.cur;
			this.cur = this.old;
			this.old = prev;
			this.copy(this.last, this.frozen);
			this.cur.reset(p);
			this.fadePos = 0;
		}
		this.cur.process(out, n, p);
		this.copy(p, this.last);
		if (this.fadePos < 0) return;
		if (this.scratch.length < n) this.scratch = new Float32Array(n);
		const s = this.scratch;
		this.old.process(s, n, this.frozen);
		const len = this.fadeLen;
		for (let i = 0; i < n; i++) {
			const t = Math.min(1, (this.fadePos + i) / len);
			const w = t * 1.5707963267948966;
			out[i] = out[i] * Math.sin(w) + s[i] * Math.cos(w);
		}
		this.fadePos += n;
		if (this.fadePos >= len) this.fadePos = -1;
	}
}
