/**
 * Synthèse du 4 cylindres en ligne (B16 VTEC, en esprit). Modèle « impulsions + résonateurs » :
 *
 *   allumages (4 par cycle de 720°, rpm/60 × 2 Hz) → impulsion de pression (bi-exponentielle) par
 *   cylindre, légèrement inégale d'un cylindre à l'autre et d'un cycle à l'autre
 *   → ligne d'échappement (deux guides d'onde à retard) → caisse (passe-bas résonant)
 *   + admission (passe-bande, la bascule VTEC la fait hurler) + bruit de combustion
 *   → saturation douce → anti-continu.
 *
 * La charge (`load`, 0..1) raidit les impulsions et ouvre le filtre ; `vtec` (0..1) les raidit encore,
 * pousse l'admission et la saturation ; `limiter` (0/1) déclenche la coupure d'injection du rupteur.
 *
 * ⚠ Classe AUTONOME : elle est sérialisée avec `toString()` dans le module de l'AudioWorklet.
 * Aucune référence hors de la classe (ni import, ni constante de module, ni fonction utilitaire).
 */
export class EngineDsp {
	sr: number;

	/* Paramètres lissés par échantillon. */
	rpm = 800;
	load = 0;
	vtec = 0;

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

	/* Guides d'onde d'échappement. */
	buf1: Float32Array;
	len1: number;
	w1 = 0;
	lp1 = 0;
	buf2: Float32Array;
	len2: number;
	w2 = 0;
	lp2 = 0;

	/* Biquads : coefficients [b0, b1, b2, a1, a2] et états [x1, x2, y1, y2]. */
	cBody = new Float64Array(5);
	sBody = new Float64Array(4);
	cIn = new Float64Array(5);
	sIn = new Float64Array(4);
	cNz = new Float64Array(5);
	sNz = new Float64Array(4);

	/* Mélange, recalculé par bloc. */
	intakeAmt = 0;
	raspAmt = 0;
	drive = 1;
	driveNorm = 1;

	/* Anti-continu de sortie. */
	dcX = 0;
	dcY = 0;
	rHp: number;

	seed = 0x2f6b1d3;

	constructor(sampleRate: number) {
		this.sr = sampleRate;
		// Ligne longue ~ 2,4 m (résonances impaires autour de 70 Hz), collecteur court ~ 0,45 m.
		this.len1 = Math.max(8, Math.round(sampleRate / (2 * 72)));
		this.len2 = Math.max(8, Math.round(sampleRate / (2 * 380)));
		this.buf1 = new Float32Array(this.len1);
		this.buf2 = new Float32Array(this.len2);
		this.rHp = 1 - (2 * Math.PI * 22) / sampleRate;
		this.biquad(this.cNz, 1, 2300, 0.7);
		this.block();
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

	/** Coefficients dépendant du régime et de la charge : une fois par bloc de rendu. */
	block(): void {
		const rpm = this.rpm;
		const load = this.load;
		const vtec = this.vtec;
		const n = Math.min(1, Math.max(0, (rpm - this.idleRpm) / Math.max(500, this.redRpm - this.idleRpm)));
		const interval = 30 / Math.max(rpm, 100);
		const tauD = Math.min(0.45 * interval, 0.0036) * (1 - 0.22 * load) * (1 - 0.3 * vtec) + 0.00028;
		const tauR = 0.00022;
		this.d1 = Math.exp(-1 / (tauD * this.sr));
		this.d2 = Math.exp(-1 / (tauR * this.sr));

		const bodyF = 620 + 950 * n * (0.35 + 0.65 * load) + 1700 * vtec * (0.3 + 0.7 * load);
		this.biquad(this.cBody, 0, bodyF, 0.78 + 0.8 * vtec);
		this.biquad(this.cIn, 1, 300 + 0.115 * rpm, 2.1 + 1.2 * vtec);

		this.intakeAmt = (0.1 + 0.32 * load) * (0.3 + 0.7 * n) + 0.95 * vtec * (0.35 + 0.65 * load);
		this.raspAmt = 0.04 + 0.2 * load * n + 0.16 * vtec;
		this.drive = 1.1 + 1.3 * load + 1.6 * vtec * load;
		this.driveNorm = 1 / Math.tanh(this.drive * 0.9);
	}

	/**
	 * Remplit `out[0..n)`. Cibles du bloc : régime (tr/min), charge 0..1, vtec 0..1, rupteur 0/1,
	 * et la plage de régime de la voiture (ralenti, rupteur). Aucune allocation.
	 */
	process(
		out: Float32Array,
		n: number,
		rpmT: number,
		loadT: number,
		vtecT: number,
		limT: number,
		idleT = 800,
		redT = 8200,
	): void {
		const sr = this.sr;
		if (idleT > 0) this.idleRpm = idleT;
		if (redT > this.idleRpm) this.redRpm = redT;
		const kR = 1 - Math.exp(-1 / (0.018 * sr));
		const kL = 1 - Math.exp(-1 / (0.03 * sr));
		const kV = 1 - Math.exp(-1 / (0.05 * sr));
		const cB = this.cBody;
		const sB = this.sBody;
		const cI = this.cIn;
		const sI = this.sIn;
		const cN = this.cNz;
		const sN = this.sNz;
		const buf1 = this.buf1;
		const buf2 = this.buf2;
		const len1 = this.len1;
		const len2 = this.len2;
		const limiting = limT > 0.5;
		const target = rpmT > 0 ? rpmT : 0;

		this.block();

		for (let i = 0; i < n; i++) {
			this.rpm += (target - this.rpm) * kR;
			this.load += (loadT - this.load) * kL;
			this.vtec += (vtecT - this.vtec) * kV;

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
			this.pos += rpmEff / 30 / sr;

			if (this.pos >= this.thr) {
				this.pos -= this.thr;
				const r = this.rand();
				// Allumage suivant légèrement décalé (plus irrégulier au ralenti).
				const idle = 1 - Math.min(1, Math.max(0, (this.rpm - this.idleRpm) / 2500));
				this.thr = 1 + (r - 0.5) * (0.018 + 0.05 * idle);
				this.cyl = (this.cyl + 1) & 3;
				const cylGain = this.cyl === 0 ? 1 : this.cyl === 1 ? 0.93 : this.cyl === 2 ? 1.05 : 0.97;
				const jitter = 1 + (this.rand() - 0.5) * 0.12;
				let a = (0.34 + 0.66 * this.load) * cylGain * jitter;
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
			const y1 = x - 0.5 * this.lp1;
			buf1[this.w1] = y1;
			if (++this.w1 >= len1) this.w1 = 0;
			const r2 = buf2[this.w2];
			this.lp2 += (r2 - this.lp2) * 0.6;
			const y2 = y1 + 0.32 * this.lp2;
			buf2[this.w2] = y2;
			if (++this.w2 >= len2) this.w2 = 0;

			// Caisse : passe-bas résonant.
			const body = cB[0] * y2 + cB[1] * sB[0] + cB[2] * sB[1] - cB[3] * sB[2] - cB[4] * sB[3];
			sB[1] = sB[0];
			sB[0] = y2;
			sB[3] = sB[2];
			sB[2] = body;

			// Admission : passe-bande sur les impulsions, souffle compris.
			const xin = hp + burst * 0.5;
			const intake = cI[0] * xin + cI[1] * sI[0] + cI[2] * sI[1] - cI[3] * sI[2] - cI[4] * sI[3];
			sI[1] = sI[0];
			sI[0] = xin;
			sI[3] = sI[2];
			sI[2] = intake;

			// Râpe de combustion.
			const rasp = cN[0] * burst + cN[1] * sN[0] + cN[2] * sN[1] - cN[3] * sN[2] - cN[4] * sN[3];
			sN[1] = sN[0];
			sN[0] = burst;
			sN[3] = sN[2];
			sN[2] = rasp;

			const mix = body + intake * this.intakeAmt * 2.2 + rasp * this.raspAmt * 3;
			const sat = Math.tanh(mix * this.drive) * this.driveNorm;

			const dc = sat - this.dcX + this.rHp * this.dcY;
			this.dcX = sat;
			this.dcY = dc;
			out[i] = dc * 0.42;
		}
	}
}
