/**
 * ============================================================================
 * CYCLING-ENGINE.JS — Moteur physiologique & prescription cycliste (ES6 pur)
 * ============================================================================
 * Modules implémentés :
 *   1. Capacité physiologique : CP/W' (OLS + garde-fous), LT1, W'bal O(1)
 *   2. Charge d'entraînement  : 3-zones, eLoad3, bTRIMP, LuTRIMP, sRPE, EWMA, Monotonie
 *   3. Durabilité             : Découplage Pw:Hr, pente EF/kJ, MMP Frais vs Fatigué
 *   4. État de forme          : Z-scores 28j, Check-in subjectif, filtre RR, Mini-LSCT & Paradoxe
 *   5. Décision & Adaptation  : Fusion pondérée Rd, Feux + Vetos, détecteur de progression
 *   6. Prescription & Live    : TID/Mésocycle, 7 archétypes, solveur 30/30, Autorégulation FTMS
 * ============================================================================
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CyclingEngine = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ==========================================================================
     UTILITAIRES MATHÉMATIQUES & STATISTIQUES
     ========================================================================== */
  const MathUtils = {
    clamp(val, min, max) {
      return Math.max(min, Math.min(max, val));
    },

    mean(arr) {
      if (!arr || arr.length === 0) return 0;
      let sum = 0;
      for (let i = 0; i < arr.length; i++) sum += arr[i];
      return sum / arr.length;
    },

    stdSample(arr) {
      if (!arr || arr.length < 2) return 0;
      const m = this.mean(arr);
      let sumSq = 0;
      for (let i = 0; i < arr.length; i++) {
        const d = arr[i] - m;
        sumSq += d * d;
      }
      return Math.sqrt(sumSq / (arr.length - 1));
    },

    median(arr) {
      if (!arr || arr.length === 0) return 0;
      const sorted = Array.from(arr).sort((a, b) => a - b);
      const mid = Math.floor(sorted.length / 2);
      return sorted.length % 2 === 0
        ? (sorted[mid - 1] + sorted[mid]) / 2
        : sorted[mid];
    },

    /** Z-score intra-individuel avec plancher sigmaMin (exige >= minSamples points) */
    zScore(value, baselineValues, sigmaMin = 0.5, minSamples = 7) {
      const valid = (baselineValues || []).filter(Number.isFinite);
      if (valid.length < minSamples || !Number.isFinite(value)) {
        return { z: 0, coldStart: true, mean: this.mean(valid), std: this.stdSample(valid) };
      }
      const mu = this.mean(valid);
      const sigma = Math.max(this.stdSample(valid), sigmaMin);
      const z = this.clamp((value - mu) / sigma, -3, 3);
      return { z, coldStart: false, mean: mu, std: sigma };
    },

    /** Puissance lissée glissante sur w secondes */
    rollingMean(series, windowSec = 3) {
      const n = series.length;
      const out = new Float32Array(n);
      let sum = 0;
      for (let i = 0; i < n; i++) {
        sum += series[i];
        if (i >= windowSec) sum -= series[i - windowSec];
        const count = i < windowSec ? i + 1 : windowSec;
        out[i] = sum / count;
      }
      return out;
    },

    /** Normalized Power (NP) standard sur fenêtre glissante 30s */
    normalizedPower(watts) {
      const n = watts.length;
      if (n === 0) return 0;
      if (n < 30) return this.mean(watts);
      const roll30 = this.rollingMean(watts, 30);
      let sum4 = 0;
      let count = 0;
      for (let i = 29; i < n; i++) {
        const v = roll30[i];
        sum4 += v * v * v * v;
        count++;
      }
      return count > 0 ? Math.pow(sum4 / count, 0.25) : this.mean(watts);
    }
  };

  /* ==========================================================================
     MODULE 1 : CAPACITÉ PHYSIOLOGIQUE (CP, W', LT1 & W'bal)
     ========================================================================== */
  const CapacityModel = {
    /**
     * Régression linéaire Travail-Temps : W(t) = W' + CP * t
     * @param {Array<{t:number, p:number}>} efforts - Durées t en [180..1200] s
     * @param {Object} opts - Garde-fous qualité
     */
    fitCriticalPower(efforts, opts = {}) {
      const minSpanSec = opts.minSpanSec ?? 420; // >= 7 min d'écart
      const minR2 = opts.minR2 ?? 0.98;
      const maxRelSeeCp = opts.maxRelSeeCp ?? 0.05;
      const wPrimeMin = opts.wPrimeMin ?? 5000;
      const wPrimeMax = opts.wPrimeMax ?? 35000;

      const valid = (efforts || [])
        .filter(e => e && e.t >= 180 && e.t <= 1200 && e.p > 50)
        .map(e => ({ t: e.t, p: e.p, w: e.p * e.t }))
        .sort((a, b) => a.t - b.t);

      const n = valid.length;
      if (n < 2) {
        return { accepted: false, reason: 'Moins de 2 efforts valides dans [180..1200] s.' };
      }
      const span = valid[n - 1].t - valid[0].t;
      if (span < minSpanSec) {
        return { accepted: false, reason: `Écart de durées insuffisant (${span}s < ${minSpanSec}s).` };
      }

      let sumT = 0, sumW = 0, sumTT = 0, sumTW = 0;
      for (const e of valid) {
        sumT += e.t;
        sumW += e.w;
        sumTT += e.t * e.t;
        sumTW += e.t * e.w;
      }

      const denom = n * sumTT - sumT * sumT;
      if (denom <= 0) {
        return { accepted: false, reason: 'Durées identiques, régression impossible.' };
      }

      const cp = (n * sumTW - sumT * sumW) / denom;
      const wPrime = (sumW - cp * sumT) / n;

      // Calcul R² et SEE(CP) si n >= 3
      const meanT = sumT / n;
      const meanW = sumW / n;
      let ssTot = 0, ssRes = 0, sxx = 0;
      for (const e of valid) {
        const wPred = wPrime + cp * e.t;
        ssTot += (e.w - meanW) ** 2;
        ssRes += (e.w - wPred) ** 2;
        sxx += (e.t - meanT) ** 2;
      }
      const r2 = ssTot > 0 ? 1 - ssRes / ssTot : 1;
      const seCp = n >= 3 ? Math.sqrt(ssRes / (n - 2)) / Math.sqrt(sxx) : 0;
      const relSeeCp = cp > 0 ? seCp / cp : Infinity;

      const reasons = [];
      if (cp <= 50) reasons.push(`CP aberrante (${cp.toFixed(1)} W)`);
      if (wPrime < wPrimeMin || wPrime > wPrimeMax) {
        reasons.push(`W' hors plage [${wPrimeMin}..${wPrimeMax} J] (${Math.round(wPrime)} J)`);
      }
      if (n >= 3 && r2 < minR2) reasons.push(`R² insuffisant (${r2.toFixed(4)} < ${minR2})`);
      if (n >= 3 && relSeeCp > maxRelSeeCp) {
        reasons.push(`SEE(CP) trop élevée (${(relSeeCp * 100).toFixed(1)}% > ${(maxRelSeeCp * 100).toFixed(1)}%)`);
      }

      return {
        accepted: reasons.length === 0,
        reason: reasons.length ? reasons.join(' ; ') : 'OK',
        cp: Math.round(cp * 10) / 10,
        wPrime: Math.round(wPrime),
        r2: Math.round(r2 * 10000) / 10000,
        relSeeCp: Math.round(relSeeCp * 10000) / 10000,
        nEfforts: n
      };
    },

    /** Puissance prédite par le modèle hyperbolique à une durée t (s) */
    predictPower(tSec, cp, wPrime) {
      return cp + wPrime / tSec;
    },

    /**
     * Sélection automatique d'ancrages MMP dans les bandes B1=[180..360]s et B2=[720..1200]s
     * et détection de dépassement > 2% par rapport au profil actuel.
     */
    selectAnchorsFromMmp(mmpPoints, currentProfile) {
      const b1 = mmpPoints.filter(pt => pt.t >= 180 && pt.t <= 360 && pt.p > 50);
      const b2 = mmpPoints.filter(pt => pt.t >= 720 && pt.t <= 1200 && pt.p > 50);
      if (b1.length === 0 || b2.length === 0) {
        return { breakout: false, anchors: [], maxGainPct: 0 };
      }

      const ratioToCurrent = (pt) => {
        if (!currentProfile || !currentProfile.cp || !currentProfile.wPrime) return 1.05;
        return pt.p / this.predictPower(pt.t, currentProfile.cp, currentProfile.wPrime);
      };

      const bestB1 = b1.reduce((best, cur) => (ratioToCurrent(cur) > ratioToCurrent(best) ? cur : best));
      const bestB2 = b2.reduce((best, cur) => (ratioToCurrent(cur) > ratioToCurrent(best) ? cur : best));

      // Optionnel : meilleur point intermédiaire (360..720s) s'il est sur ou au-dessus de la corde B1-B2
      const anchors = [bestB1, bestB2];
      const mid = mmpPoints.filter(pt => pt.t > 360 && pt.t < 720 && pt.p > 50);
      if (mid.length > 0) {
        const slope = (bestB2.p * bestB2.t - bestB1.p * bestB1.t) / (bestB2.t - bestB1.t);
        const intercept = bestB1.p * bestB1.t - slope * bestB1.t;
        const bestMid = mid.reduce((best, cur) => (ratioToCurrent(cur) > ratioToCurrent(best) ? cur : best));
        const chordW = intercept + slope * bestMid.t;
        if (bestMid.p * bestMid.t >= chordW * 0.99) {
          anchors.splice(1, 0, bestMid);
        }
      }

      const maxRatio = Math.max(...anchors.map(ratioToCurrent));
      const maxGainPct = (maxRatio - 1) * 100;

      return {
        breakout: maxGainPct >= 2.0,
        maxGainPct: Math.round(maxGainPct * 100) / 100,
        anchors
      };
    },

    /** Délimitation des 3 domaines physiologiques */
    getDomainThresholds(profile) {
      const cp = profile.cp;
      const lt1 = profile.lt1 ?? Math.round(0.78 * cp);
      return { lt1, cp };
    },

    classifyDomain(watts, profile) {
      const { lt1, cp } = this.getDomainThresholds(profile);
      if (watts < lt1) return 'Z1';
      if (watts <= cp) return 'Z2';
      return 'Z3';
    }
  };

  /**
   * Suivi W'bal en temps réel O(1) à 1 Hz
   * mode = 'differential' (Skiba 2015) ou 'skiba2012' (tau empirique)
   */
  class WbalTracker {
    constructor(profile, mode = 'differential') {
      this.cp = profile.cp;
      this.wPrime = profile.wPrime;
      this.kappa = profile.kappa ?? 1.0;
      this.mode = mode;
      this.wbal = this.wPrime;
    }

    reset() {
      this.wbal = this.wPrime;
    }

    step(watts, dtSec = 1) {
      if (watts > this.cp) {
        this.wbal = Math.max(0, this.wbal - (watts - this.cp) * dtSec);
      } else {
        const dcp = this.cp - watts;
        if (dcp > 0 && this.wbal < this.wPrime) {
          if (this.mode === 'skiba2012') {
            const tau = 546 * Math.exp(-0.01 * dcp) + 316;
            this.wbal = this.wPrime - (this.wPrime - this.wbal) * Math.exp(-(this.kappa * dtSec) / tau);
          } else {
            this.wbal = this.wPrime - (this.wPrime - this.wbal) * Math.exp(-(this.kappa * dcp * dtSec) / this.wPrime);
          }
        }
      }
      return this.wbal;
    }

    getPct() {
      return this.wPrime > 0 ? this.wbal / this.wPrime : 1;
    }

    static computeStream(wattsArray, profile, mode = 'differential') {
      const tracker = new WbalTracker(profile, mode);
      const out = new Float32Array(wattsArray.length);
      for (let i = 0; i < wattsArray.length; i++) {
        out[i] = tracker.step(wattsArray[i], 1);
      }
      return out;
    }
  }

  /* ==========================================================================
     MODULE 2 : QUANTIFICATION DE LA CHARGE (3-ZONES, TRIMP, sRPE, EWMA)
     ========================================================================== */
  const LoadModel = {
    computeSessionLoad(streams, profile, sRpeInput = null) {
      const watts = streams.watts || [];
      const hr = streams.hr || [];
      const n = watts.length;
      if (n === 0) {
        return {
          durationSec: 0, totalKj: 0, relKj: 0,
          zonesMin: { z1: 0, z2: 0, z3: 0 },
          eLoad3: 0, bTrimp: 0, luTrimp: 0, sRpe: 0, sRpeEstimated: true
        };
      }

      const { lt1, cp } = CapacityModel.getDomainThresholds(profile);
      const smoothed3s = MathUtils.rollingMean(watts, 3);

      let totalJoules = 0;
      let sZ1 = 0, sZ2 = 0, sZ3 = 0;
      let hrZ1 = 0, hrZ2 = 0, hrZ3 = 0;
      let bTrimp = 0;

      const hrRest = profile.hrRest ?? 50;
      const hrMax = profile.hrMax ?? 190;
      const hrSpan = Math.max(20, hrMax - hrRest);
      const isFemale = profile.sex === 'F';
      const a = isFemale ? 0.86 : 0.64;
      const b = isFemale ? 1.67 : 1.92;
      const hrLt1 = profile.hrLt1 ?? Math.round(hrRest + 0.72 * hrSpan);
      const hrCp = profile.hrCp ?? Math.round(hrRest + 0.88 * hrSpan);

      for (let i = 0; i < n; i++) {
        totalJoules += watts[i];

        // 3 domaines sur puissance lissée 3s
        const p3 = smoothed3s[i];
        if (p3 < lt1) sZ1++;
        else if (p3 <= cp) sZ2++;
        else sZ3++;

        // TRIMP si FC valide présente
        const h = hr[i];
        if (h > 30) {
          const dHr = MathUtils.clamp((h - hrRest) / hrSpan, 0, 1);
          bTrimp += (1 / 60) * dHr * a * Math.exp(b * dHr);
          if (h < hrLt1) hrZ1++;
          else if (h <= hrCp) hrZ2++;
          else hrZ3++;
        }
      }

      const totalKj = totalJoules / 1000;
      const relKj = profile.massKg > 0 ? totalKj / profile.massKg : 0;
      const zonesMin = {
        z1: Math.round((sZ1 / 60) * 100) / 100,
        z2: Math.round((sZ2 / 60) * 100) / 100,
        z3: Math.round((sZ3 / 60) * 100) / 100
      };

      const eLoad3 = 1.0 * zonesMin.z1 + 2.0 * zonesMin.z2 + 4.5 * zonesMin.z3;
      const luTrimp = 1.0 * (hrZ1 / 60) + 2.0 * (hrZ2 / 60) + 3.0 * (hrZ3 / 60);

      // Session-RPE (Foster) ou estimation de secours pour l'historique .FIT
      const durMin = n / 60;
      let sRpe, sRpeEstimated;
      if (Number.isFinite(sRpeInput) && sRpeInput >= 0) {
        sRpe = sRpeInput * durMin;
        sRpeEstimated = false;
      } else {
        // Estimation conservatrice calibrée sur eLoad3 (equiv. RPE 3 en Z1, 6 en Z2, 9+ en Z3)
        sRpe = 3.0 * zonesMin.z1 + 6.0 * zonesMin.z2 + 9.5 * zonesMin.z3;
        sRpeEstimated = true;
      }

      return {
        durationSec: n,
        totalKj: Math.round(totalKj * 10) / 10,
        relKj: Math.round(relKj * 100) / 100,
        zonesMin,
        eLoad3: Math.round(eLoad3 * 10) / 10,
        bTrimp: Math.round(bTrimp * 10) / 10,
        luTrimp: Math.round(luTrimp * 10) / 10,
        sRpe: Math.round(sRpe),
        sRpeEstimated
      };
    },

    /**
     * Calcul multi-canaux EWMA, rampe hebdo, Z-scores de charge aiguë et Monotonie/Strain de Foster.
     * @param {Array<{date:string, sRpe:number, bTrimp:number, z3Min:number}>} dailyLoads - Triés par jour (inclut les zéros)
     */
    computeLoadDynamics(dailyLoads) {
      const alpha = (tau) => 1 - Math.exp(-1 / tau);
      const a42 = alpha(42), a28 = alpha(28), a7 = alpha(7);

      let ctlSrpe = 0, atlSrpe = 0;
      let ctlHr = 0, atlHr = 0;
      let ctlZ3 = 0, atlZ3 = 0;

      const results = [];
      const atlSrpeHist = [];
      const atlZ3Hist = [];

      for (let i = 0; i < dailyLoads.length; i++) {
        const d = dailyLoads[i];
        const lSrpe = d.sRpe || 0;
        const lHr = d.bTrimp || 0;
        const lZ3 = d.z3Min || 0;

        ctlSrpe = a42 * lSrpe + (1 - a42) * ctlSrpe;
        atlSrpe = a7 * lSrpe + (1 - a7) * atlSrpe;
        ctlHr = a42 * lHr + (1 - a42) * ctlHr;
        atlHr = a7 * lHr + (1 - a7) * atlHr;
        ctlZ3 = a28 * lZ3 + (1 - a28) * ctlZ3;
        atlZ3 = a7 * lZ3 + (1 - a7) * atlZ3;

        // Z-score de charge aiguë sur les 28 jours précédents
        const winStart = Math.max(0, i - 28);
        const zAtlObj = MathUtils.zScore(atlSrpe, atlSrpeHist.slice(winStart), 15, 7);
        const zAtlZ3Obj = MathUtils.zScore(atlZ3, atlZ3Hist.slice(winStart), 1.0, 7);

        atlSrpeHist.push(atlSrpe);
        atlZ3Hist.push(atlZ3);

        // Rampe absolue hebdomadaire (sans ACWR)
        const prev7Ctl = i >= 7 ? results[i - 7].ctlSrpe : 0;
        const ramp7Ctl = ctlSrpe - prev7Ctl;

        // Monotonie & Strain de Foster (7 jours glissants)
        const w7 = [];
        for (let k = Math.max(0, i - 6); k <= i; k++) {
          w7.push(dailyLoads[k].sRpe || 0);
        }
        const sum7 = w7.reduce((s, v) => s + v, 0);
        const mean7 = sum7 / w7.length;
        const sd7 = Math.max(MathUtils.stdSample(w7), 1.0);
        const monotony7 = w7.length >= 4 ? mean7 / sd7 : 0;
        const strain7 = monotony7 * sum7;

        results.push({
          date: d.date,
          ctlSrpe: Math.round(ctlSrpe * 10) / 10,
          atlSrpe: Math.round(atlSrpe * 10) / 10,
          ctlHr: Math.round(ctlHr * 10) / 10,
          atlHr: Math.round(atlHr * 10) / 10,
          ctlZ3: Math.round(ctlZ3 * 100) / 100,
          atlZ3: Math.round(atlZ3 * 100) / 100,
          ramp7Ctl: Math.round(ramp7Ctl * 10) / 10,
          zAtl: Math.round(zAtlObj.z * 100) / 100,
          zAtlZ3: Math.round(zAtlZ3Obj.z * 100) / 100,
          monotony7: Math.round(monotony7 * 100) / 100,
          strain7: Math.round(strain7),
          monotonyAlert: monotony7 > 2.0 && sum7 > 1500
        });
      }
      return results;
    }
  };

  /* ==========================================================================
     MODULE 3 : DURABILITÉ (DÉCOUPLAGE Pw:Hr, PENTE EF, MMP FRAIS VS FATIGUÉ)
     ========================================================================== */
  const DurabilityModel = {
    /**
     * Découplage aérobie intra-séance (Pw:Hr) + pente par travail cumulé S_dur
     */
    computeDecoupling(streams, profile) {
      const watts = streams.watts || [];
      const hr = streams.hr || [];
      const n = watts.length;
      const { lt1, cp } = CapacityModel.getDomainThresholds(profile);

      let totalJoules = 0, sZ3 = 0, validHrCount = 0;
      const smoothed3s = MathUtils.rollingMean(watts, 3);
      for (let i = 0; i < n; i++) {
        totalJoules += watts[i];
        if (smoothed3s[i] > cp) sZ3++;
        if (hr[i] > 40) validHrCount++;
      }

      const relKj = profile.massKg > 0 ? (totalJoules / 1000) / profile.massKg : 0;
      const z3Ratio = n > 0 ? sZ3 / n : 1;
      const eligible = (n >= 3600 || relKj >= 15) && z3Ratio < 0.10 && validHrCount >= n * 0.85;

      // Calcul S_dur (tranches <10 kJ/kg vs >=15 kJ/kg en Z1)
      let pLow = 0, hrLow = 0, cLow = 0;
      let pHigh = 0, hrHigh = 0, cHigh = 0;
      let cumJ = 0;
      for (let i = 0; i < n; i++) {
        const eRel = profile.massKg > 0 ? (cumJ / 1000) / profile.massKg : 0;
        cumJ += watts[i];
        if (i >= 600 && watts[i] >= 0.50 * cp && watts[i] <= lt1 && hr[i] > 40) {
          if (eRel < 10) { pLow += watts[i]; hrLow += hr[i]; cLow++; }
          else if (eRel >= 15) { pHigh += watts[i]; hrHigh += hr[i]; cHigh++; }
        }
      }
      let sDurPct = null;
      if (cLow >= 300 && cHigh >= 300) {
        const efLow = (pLow / cLow) / (hrLow / cLow);
        const efHigh = (pHigh / cHigh) / (hrHigh / cHigh);
        sDurPct = Math.round(((efHigh - efLow) / efLow) * 10000) / 100;
      }

      if (!eligible || n <= 1200) {
        return { eligible: false, ef1: null, ef2: null, decouplingPct: null, sDurPct };
      }

      // Exclusion des 10 premières minutes (600 s), découpe en 2 moitiés égales
      const start = 600;
      const usefulLen = n - start;
      const mid = start + Math.floor(usefulLen / 2);

      const wUseful = watts.slice(start);
      const meanUseful = MathUtils.mean(wUseful);
      const npUseful = MathUtils.normalizedPower(wUseful);
      const vi = meanUseful > 0 ? npUseful / meanUseful : 1;

      const calcHalfEf = (from, to) => {
        const wSlice = watts.slice(from, to);
        const hrSlice = [];
        for (let i = from; i < to; i++) {
          if (hr[i] > 40) hrSlice.push(hr[i]);
        }
        const meanHr = MathUtils.mean(hrSlice);
        if (meanHr <= 0) return 0;
        const pMetric = vi > 1.08 ? MathUtils.normalizedPower(wSlice) : MathUtils.mean(wSlice);
        return pMetric / meanHr;
      };

      const ef1 = calcHalfEf(start, mid);
      const ef2 = calcHalfEf(mid, n);
      const decouplingPct = ef1 > 0 ? ((ef1 - ef2) / ef1) * 100 : null;

      return {
        eligible: true,
        vi: Math.round(vi * 100) / 100,
        ef1: Math.round(ef1 * 1000) / 1000,
        ef2: Math.round(ef2 * 1000) / 1000,
        decouplingPct: decouplingPct !== null ? Math.round(decouplingPct * 100) / 100 : null,
        sDurPct
      };
    },

    /**
     * Extraction O(N) par sommes préfixes des MMP Frais (<10 kJ/kg) et Fatigué (>=thresholdKjPerKg)
     */
    computeFreshVsFatiguedMmp(watts, massKg, durations = [5, 15, 60, 180, 300, 720, 1200], fatiguedThresholdKjKg = 15) {
      const n = watts.length;
      const prefix = new Float64Array(n + 1);
      for (let i = 0; i < n; i++) prefix[i + 1] = prefix[i] + watts[i];

      const fresh = {};
      const fatigued = {};
      const resilienceRatio = {};

      for (const d of durations) {
        let maxFresh = 0;
        let maxFatigued = 0;
        if (n >= d) {
          for (let start = 0; start <= n - d; start++) {
            const avgW = (prefix[start + d] - prefix[start]) / d;
            const eStartKjKg = massKg > 0 ? (prefix[start] / 1000) / massKg : 0;
            if (eStartKjKg < 10 && avgW > maxFresh) maxFresh = avgW;
            if (eStartKjKg >= fatiguedThresholdKjKg && avgW > maxFatigued) maxFatigued = avgW;
          }
        }
        fresh[d] = Math.round(maxFresh * 10) / 10;
        fatigued[d] = Math.round(maxFatigued * 10) / 10;
        resilienceRatio[d] = (maxFresh > 0 && maxFatigued > 0)
          ? Math.round((maxFatigued / maxFresh) * 1000) / 10
          : null;
      }

      return { fresh, fatigued, resilienceRatio };
    }
  };

  /* ==========================================================================
     MODULE 4 : ÉTAT DE FORME (SUBJECTIF, FILTRE RR, MINI-LSCT & PARADOXE)
     ========================================================================== */
  const ReadinessModel = {
    /** Check-in subjectif pondéré (items 1..5) */
    computeSubjectiveScore({ sleep, legs, stressInv, motivation }) {
      const s = 0.30 * sleep + 0.35 * legs + 0.20 * stressInv + 0.15 * motivation;
      return Math.round(MathUtils.clamp(s, 1, 5) * 100) / 100;
    },

    /** Filtre physiologique RR [300..2000ms] + rejet > 20% de la médiane locale (5 battements) */
    filterRR(rawRrMs) {
      const clean = [];
      const window5 = [];
      let rejected = 0;
      for (const ms of (rawRrMs || [])) {
        if (!Number.isFinite(ms) || ms < 300 || ms > 2000) {
          rejected++;
          continue;
        }
        if (window5.length >= 3) {
          const med = MathUtils.median(window5);
          if (Math.abs(ms - med) / med > 0.20) {
            rejected++;
            continue;
          }
        }
        clean.push(ms);
        window5.push(ms);
        if (window5.length > 5) window5.shift();
      }
      const total = clean.length + rejected;
      return {
        clean,
        artifactPct: total > 0 ? Math.round((rejected / total) * 1000) / 10 : 0
      };
    },

    /** Calcul ln(rMSSD) sur tableau RR filtré */
    computeLnRmssd(rawRrMs) {
      const { clean, artifactPct } = this.filterRR(rawRrMs);
      if (clean.length < 15 || artifactPct > 15) {
        return { lnRmssd: null, artifactPct, validBeats: clean.length };
      }
      let sumSq = 0;
      for (let i = 1; i < clean.length; i++) {
        const diff = clean[i] - clean[i - 1];
        sumSq += diff * diff;
      }
      const rmssd = Math.sqrt(sumSq / (clean.length - 1));
      return {
        lnRmssd: rmssd > 0 ? Math.round(Math.log(rmssd) * 1000) / 1000 : null,
        artifactPct,
        validBeats: clean.length
      };
    },

    /**
     * Extraction des métriques du Mini-LSCT (11 min = 660 s) :
     * [0..300) palier 1 (55% CP), [300..600) palier 2 (75% CP), [600..660) repos passif
     */
    extractMiniLsct(streams, rpeSub, rrRest60s = []) {
      const watts = streams.watts || [];
      const hr = streams.hr || [];
      if (hr.length < 660) {
        return { valid: false, reason: 'Durée inférieure à 660 s pour un Mini-LSCT complet.' };
      }

      const hrStage2 = Array.from(hr.slice(480, 600)).filter(v => v > 40);
      const pStage2 = Array.from(watts.slice(480, 600));
      const hrEnd2 = MathUtils.mean(Array.from(hr.slice(595, 600)).filter(v => v > 40));
      const hrEndRest = MathUtils.mean(Array.from(hr.slice(655, 660)).filter(v => v > 40));

      const hrSub = MathUtils.mean(hrStage2);
      const pSub = MathUtils.mean(pStage2);
      const efLsct = hrSub > 0 ? pSub / hrSub : 0;
      const hrr60 = Math.max(0, hrEnd2 - hrEndRest);
      const hrvPost = this.computeLnRmssd(rrRest60s);

      return {
        valid: hrSub > 40,
        hrSub: Math.round(hrSub * 10) / 10,
        pSub: Math.round(pSub * 10) / 10,
        efLsct: Math.round(efLsct * 1000) / 1000,
        rpeSub,
        hrr60: Math.round(hrr60 * 10) / 10,
        lnRmssd60s: hrvPost.lnRmssd
      };
    },

    /**
     * Règle d'interprétation croisée anti-faux positif (Hammes 2016 / Decroix 2018)
     */
    evaluateMiniLsct(currentTest, baselineTests, zSubjToday = 0) {
      const zFcObj = MathUtils.zScore(currentTest.hrSub, baselineTests.map(t => t.hrSub), 2.0, 5);
      const zRpeObj = MathUtils.zScore(currentTest.rpeSub, baselineTests.map(t => t.rpeSub), 0.5, 5);
      const zHrrObj = MathUtils.zScore(currentTest.hrr60, baselineTests.map(t => t.hrr60), 2.5, 5);

      const zFc = zFcObj.z;
      const zRpe = zRpeObj.z;
      const zHrr = zHrrObj.z;

      const overreachingAlert = !zFcObj.coldStart && zFc <= -0.5 && (zRpe >= 1.0 || zSubjToday <= -1.0);

      let zLsct;
      if (overreachingAlert) {
        zLsct = -(0.55 * Math.abs(zFc) + 0.45 * Math.max(zRpe, 0.5));
      } else {
        zLsct = 0.45 * (-zFc) + 0.35 * (-zRpe) + 0.20 * zHrr;
      }

      return {
        coldStart: zFcObj.coldStart,
        zFc: Math.round(zFc * 100) / 100,
        zRpe: Math.round(zRpe * 100) / 100,
        zHrr: Math.round(zHrr * 100) / 100,
        zLsct: Math.round(MathUtils.clamp(zLsct, -3, 3) * 100) / 100,
        overreachingAlert
      };
    },

    /** Évaluation HRV matinale sur moyenne glissante 7 jours (H7) */
    evaluateMorningHrv(last7DaysLnRmssd, baseline28dH7, zSubjToday = 0) {
      const valid7 = (last7DaysLnRmssd || []).filter(Number.isFinite);
      if (valid7.length < 4) return { available: false, h7: null, zH7: 0 };

      const h7 = MathUtils.mean(valid7);
      const zObj = MathUtils.zScore(h7, baseline28dH7, 0.08, 7);
      let zH7 = zObj.z;

      // Garde-fou parasympathique : pic HRV isolé + forte fatigue subjective
      if (!zObj.coldStart && zH7 > 0.5 && zSubjToday <= -1.0) {
        zH7 = -Math.min(Math.abs(zH7), 1.5);
      }

      return {
        available: !zObj.coldStart,
        h7: Math.round(h7 * 1000) / 1000,
        zH7: Math.round(zH7 * 100) / 100
      };
    }
  };

  /* ==========================================================================
     MODULE 5 : SCORE DE DÉCISION (Rd) & DÉTECTEUR D'ADAPTATION
     ========================================================================== */
  const DecisionEngine = {
    /**
     * Fusion pondérée multi-sources avec gestion des données manquantes et règles de Veto
     */
    computeReadinessDecision({
      subjScoreToday = null,
      subjBaseline28d = [],
      lsctEval = null,
      daysSinceLsct = 99,
      zAtl = 0,
      zAtlZ3 = 0,
      hrvEval = null,
      plannedDomain = 'Z2'
    }) {
      // 1. Composante Subjective (poids 0.45)
      const hasSubj = Number.isFinite(subjScoreToday);
      const zSubjObj = hasSubj
        ? MathUtils.zScore(subjScoreToday, subjBaseline28d, 0.35, 7)
        : { z: 0, coldStart: true };

      // Mode Cold Start (< 7 jours de baseline) : seuils absolus prudents sur S_subj
      if (hasSubj && zSubjObj.coldStart) {
        let status = 'GREEN';
        let rd = 72;
        if (subjScoreToday < 2.2) { status = 'RED'; rd = 40; }
        else if (subjScoreToday < 2.8) { status = 'ORANGE'; rd = 55; }
        return {
          coldStart: true,
          rd,
          zGlobal: 0,
          status,
          vetoes: status === 'RED' ? ['COLD_START_LOW_SUBJ'] : [],
          components: { zSubj: 0, zLsct: 0, zLoad: 0, zHrv: 0 }
        };
      }

      // 2. Composante Mini-LSCT (poids 0.30, décroissance sur 4 jours)
      const deltaLsct = (lsctEval && !lsctEval.coldStart)
        ? Math.max(0, 1 - daysSinceLsct / 4)
        : 0;
      const zLsct = lsctEval ? lsctEval.zLsct : 0;

      // 3. Composante Stress de charge (poids 0.15, toujours disponible)
      const zLoad = -(0.6 * Math.max(0, zAtl) + 0.4 * Math.max(0, zAtlZ3));

      // 4. Composante HRV matinale 7j (poids 0.10)
      const deltaHrv = (hrvEval && hrvEval.available) ? 1 : 0;
      const zHrv = hrvEval ? hrvEval.zH7 : 0;

      const terms = [
        { w: 0.45, delta: hasSubj ? 1 : 0, z: zSubjObj.z },
        { w: 0.30, delta: deltaLsct, z: zLsct },
        { w: 0.15, delta: 1, z: zLoad },
        { w: 0.10, delta: deltaHrv, z: zHrv }
      ];

      let num = 0, den = 0;
      for (const t of terms) {
        num += t.delta * t.w * t.z;
        den += t.delta * t.w;
      }

      const zGlobal = den > 0 ? num / den : 0;
      const rd = Math.round(MathUtils.clamp(70 + 15 * zGlobal, 0, 100));

      // Règles de veto prioritaires
      const vetoes = [];
      if (hasSubj && zSubjObj.z <= -1.5) vetoes.push('VETO_SUBJECTIVE_LOW');
      if (lsctEval && lsctEval.overreachingAlert && daysSinceLsct <= 3) vetoes.push('VETO_LSCT_OVERREACHING');

      let status = 'GREEN';
      if (rd < 48 || vetoes.length > 0) {
        status = 'RED';
      } else if (rd < 62 || (zAtlZ3 >= 1.5 && plannedDomain === 'Z3')) {
        status = 'ORANGE';
      }

      return {
        coldStart: false,
        rd,
        zGlobal: Math.round(zGlobal * 100) / 100,
        status,
        vetoes,
        components: {
          zSubj: Math.round(zSubjObj.z * 100) / 100,
          zLsct: Math.round(zLsct * 100) / 100,
          zLoad: Math.round(zLoad * 100) / 100,
          zHrv: Math.round(zHrv * 100) / 100
        }
      };
    },

    /**
     * Détecteur double signal d'adaptation (Mécanique directe + Précoce sous-maximale)
     */
    detectAdaptation({ mmpPoints, currentProfile, recentLsctEvals = [], recentLongDecouplings = [] }) {
      const signals = [];

      // Signal 1 : preuve mécanique directe (> +2% sur enveloppe CP/W')
      const anchorCheck = CapacityModel.selectAnchorsFromMmp(mmpPoints || [], currentProfile);
      let proposedFit = null;
      if (anchorCheck.breakout) {
        const fit = CapacityModel.fitCriticalPower(anchorCheck.anchors);
        if (fit.accepted && fit.cp > currentProfile.cp) {
          proposedFit = fit;
          signals.push({
            type: 'MECHANICAL_BREAKOUT',
            message: `Nouvelle enveloppe MMP (+${anchorCheck.maxGainPct}%) : CP estimée ${fit.cp} W, W' ${fit.wPrime} J.`,
            suggestedCp: fit.cp,
            suggestedWPrime: fit.wPrime
          });
        }
      }

      // Signal 2a : 2 Mini-LSCT consécutifs espacés >= 5 jours montrant adaptation aérobie
      if (recentLsctEvals.length >= 2) {
        const prev = recentLsctEvals[recentLsctEvals.length - 2];
        const last = recentLsctEvals[recentLsctEvals.length - 1];
        const daysApart = Math.abs((new Date(last.dateIso) - new Date(prev.dateIso)) / 86400000);
        const cond = (ev) => ev.zFc <= -0.75 && ev.zRpe <= 0 && (ev.zSubj ?? 0) >= -0.5 && !ev.overreachingAlert;
        if (daysApart >= 5 && cond(prev) && cond(last)) {
          signals.push({
            type: 'EARLY_AEROBIC_LSCT',
            message: 'Adaptation aérobie confirmée sur 2 Mini-LSCT : envisager +2 à +3% sur CP ou test 3+12 min.',
            suggestedCpRange: [Math.round(currentProfile.cp * 1.02), Math.round(currentProfile.cp * 1.03)]
          });
        }
      }

      // Signal 2b : 2 sorties longues consécutives avec découplage < 3.5% à travail croissant
      if (recentLongDecouplings.length >= 2) {
        const prev = recentLongDecouplings[recentLongDecouplings.length - 2];
        const last = recentLongDecouplings[recentLongDecouplings.length - 1];
        if (
          prev.decouplingPct !== null && last.decouplingPct !== null &&
          prev.decouplingPct < 3.5 && last.decouplingPct < 3.5 &&
          last.relKj >= prev.relKj
        ) {
          signals.push({
            type: 'DURABILITY_ADAPTATION',
            message: `Excellente durabilité (< 3,5% de découplage à ${last.relKj} kJ/kg) : progression de LT1/résilience.`
          });
        }
      }

      return {
        adaptationDetected: signals.length > 0,
        signals,
        proposedFit
      };
    }
  };

  /* ==========================================================================
     MODULE 6 : MOTEUR DE PRESCRIPTION (TID, MÉSOCYCLE, SOLVEUR 30/30, LIVE)
     ========================================================================== */
  const PrescriptionEngine = {
    /** Sélection de la TID selon le volume cycliste hebdomadaire */
    selectTidModel(weeklyHours) {
      if (weeklyHours <= 5) {
        return { model: 'PYRAMIDAL_DENSE', targetPct: { z1: 65, z2: 25, z3: 10 } };
      }
      if (weeklyHours <= 8) {
        return { model: 'PYRAMIDAL_CLASSIC', targetPct: { z1: 75, z2: 17, z3: 8 } };
      }
      return { model: 'POLARIZED', targetPct: { z1: 82, z2: 6, z3: 12 } };
    },

    /**
     * Solveur par dichotomie (précision < 0.05 W) : trouve P_on pour qu'une série intermittente
     * (ex: 10 x 30/30) atteigne exactement un creux W'bal = targetWbalFloorPct * W'
     */
    solveIntermittentPower({
      profile,
      reps = 10,
      onSec = 30,
      offSec = 30,
      offPctCp = 0.55,
      targetWbalFloorPct = 0.30,
      wbalMode = 'differential'
    }) {
      const cp = profile.cp;
      const wPrime = profile.wPrime;
      const offWatts = cp * offPctCp;

      const simulateMinPct = (onWatts) => {
        const tracker = new WbalTracker(profile, wbalMode);
        let minPct = 1.0;
        for (let r = 0; r < reps; r++) {
          for (let s = 0; s < onSec; s++) {
            tracker.step(onWatts, 1);
            const pct = tracker.getPct();
            if (pct < minPct) minPct = pct;
          }
          if (r < reps - 1) {
            for (let s = 0; s < offSec; s++) tracker.step(offWatts, 1);
          }
        }
        return minPct;
      };

      let lo = cp + 5;
      let hi = cp + (wPrime / onSec) * 1.8;
      // S'assure que la borne haute descend bien sous la cible
      while (simulateMinPct(hi) > targetWbalFloorPct && hi < cp * 3.5) hi *= 1.25;

      for (let iter = 0; iter < 32; iter++) {
        const mid = (lo + hi) / 2;
        const minPct = simulateMinPct(mid);
        if (minPct > targetWbalFloorPct) lo = mid;
        else hi = mid;
      }

      const solvedOnWatts = Math.round(((lo + hi) / 2) * 10) / 10;
      const verifiedFloorPct = Math.round(simulateMinPct(solvedOnWatts) * 1000) / 1000;

      return {
        onWatts: Math.round(solvedOnWatts),
        offWatts: Math.round(offWatts),
        verifiedFloorPct
      };
    },

    /** Dimensionnement d'un bloc continu supra-CP sur budget de déplétion fW' */
    solveContinuousSupraCpPower(profile, durationSec, fWprime = 0.45) {
      return Math.round(profile.cp + (fWprime * profile.wPrime) / durationSec);
    },

    /** Construction des 7 archétypes de séances paramétrés sur CP, W' et LT1 */
    buildWorkout(archetype, profile, opts = {}) {
      const { lt1, cp } = CapacityModel.getDomainThresholds(profile);
      const includeLsct = Boolean(opts.includeLsct);
      const scale = opts.volumeScale ?? 1.0; // Ex: 0.70 en feu ORANGE ou contraction temps
      const warmup = includeLsct
        ? { type: 'MINI_LSCT_WARMUP', duration_s: 660, stages: [
            { duration_s: 300, targetWatts: Math.round(0.55 * cp) },
            { duration_s: 300, targetWatts: Math.round(0.75 * cp) },
            { duration_s: 60, targetWatts: 0, captureHrr60: true }
          ]}
        : { type: 'WARMUP', duration_s: opts.shortWarmup ? 480 : 600, targetWatts: Math.round(0.58 * cp) };

      const cooldown = { type: 'COOLDOWN', duration_s: 420, targetWatts: Math.round(0.50 * cp) };
      const blocks = [warmup];
      let targetDomain = 'Z1';
      let ftmsMode = 'ERG';

      switch (archetype) {
        case 'ENDURANCE_Z1': {
          const mainMin = Math.max(30, Math.round((opts.durationMin ?? 75) * scale) - 17);
          blocks.push({ type: 'STEADY', domain: 'Z1', duration_s: mainMin * 60, targetWatts: Math.round(0.84 * lt1) });
          targetDomain = 'Z1';
          break;
        }
        case 'DURABILITY_ADVANCED': {
          const preFatigueMin = Math.max(35, Math.round(60 * scale));
          blocks.push({ type: 'STEADY', domain: 'Z1', duration_s: preFatigueMin * 60, targetWatts: Math.round(0.85 * lt1) });
          blocks.push({
            type: 'INTERVALS', domain: 'Z2', sets: scale < 0.8 ? 1 : 2,
            on_s: 900, onWatts: Math.round(0.90 * cp),
            off_s: 300, offWatts: Math.round(0.55 * cp)
          });
          targetDomain = 'Z2';
          break;
        }
        case 'TORQUE_FORCE': {
          const reps = Math.max(3, Math.round(5 * scale));
          blocks.push({
            type: 'INTERVALS', domain: 'Z2', sets: reps,
            on_s: 360, onWatts: Math.round(0.87 * cp), targetCadenceRpm: [50, 60],
            off_s: 180, offWatts: Math.round(0.55 * cp)
          });
          targetDomain = 'Z2';
          break;
        }
        case 'SWEETSPOT_CP_EXT': {
          const sets = Math.max(2, Math.round(3 * scale));
          blocks.push({
            type: 'INTERVALS', domain: 'Z2', sets,
            on_s: 900, onWatts: Math.round(0.92 * cp),
            off_s: 300, offWatts: Math.round(0.55 * cp)
          });
          targetDomain = 'Z2';
          break;
        }
        case 'OVER_UNDERS': {
          const sets = Math.max(2, Math.round(3 * scale));
          const overW = Math.round(cp + (0.12 * profile.wPrime) / 120);
          blocks.push({
            type: 'OVER_UNDERS', domain: 'Z2', sets, cyclesPerSet: 3,
            over_s: 120, overWatts: overW,
            under_s: 120, underWatts: Math.round(0.88 * cp),
            betweenSetsRest_s: 300, restWatts: Math.round(0.52 * cp)
          });
          targetDomain = 'Z2';
          break;
        }
        case 'VO2MAX_INTERMITTENT': {
          const sets = Math.max(2, Math.round(3 * scale));
          const reps = 10;
          const solved = this.solveIntermittentPower({
            profile, reps, onSec: 30, offSec: 30, offPctCp: 0.55, targetWbalFloorPct: 0.30
          });
          blocks.push({
            type: 'INTERMITTENT_SERIES', domain: 'Z3', sets, reps,
            on_s: 30, onWatts: solved.onWatts,
            off_s: 30, offWatts: solved.offWatts,
            predictedWbalFloorPct: solved.verifiedFloorPct,
            targetCadenceRpm: [90, 100],
            betweenSetsRest_s: 300, restWatts: Math.round(0.50 * cp)
          });
          targetDomain = 'Z3';
          break;
        }
        case 'VO2MAX_LONG': {
          const sets = Math.max(3, Math.round(5 * scale));
          const onW = this.solveContinuousSupraCpPower(profile, 240, 0.45);
          blocks.push({
            type: 'INTERVALS', domain: 'Z3', sets,
            on_s: 240, onWatts: onW, targetCadenceRpm: [90, 100],
            off_s: 240, offWatts: Math.round(0.55 * cp)
          });
          targetDomain = 'Z3';
          break;
        }
        case 'ANAEROBIC_WPRIME': {
          const sets = Math.max(3, Math.round(5 * scale));
          const onW = this.solveContinuousSupraCpPower(profile, 90, 0.65);
          blocks.push({
            type: 'INTERVALS', domain: 'Z3', sets,
            on_s: 90, onWatts: onW,
            off_s: 360, offWatts: Math.round(0.48 * cp)
          });
          targetDomain = 'Z3';
          break;
        }
        case 'RECOVERY_ACTIVE':
        default: {
          blocks.length = 0;
          blocks.push({ type: 'STEADY', domain: 'Z1', duration_s: 2100, targetWatts: Math.round(0.50 * cp) });
          return {
            archetype: 'RECOVERY_ACTIVE',
            targetDomain: 'Z1',
            ftmsMode: 'ERG',
            blocks,
            autoregulation: { ergCadenceFloorRpm: 60, maxPowerReductionPct: 0.15 }
          };
        }
      }

      blocks.push(cooldown);
      return {
        archetype,
        targetDomain,
        ftmsMode,
        blocks,
        autoregulation: {
          ergCadenceFloorRpm: 65,
          wbalFloorPct: 0.15,
          wbalRestReadyPct: 0.65,
          maxPowerReductionPct: 0.15,
          promptRpeBetweenSets: targetDomain !== 'Z1'
        }
      };
    },

    /** Génération d'un mésocycle (3:1 par défaut, bascule auto en 2:1 si fatigue ou forte charge extra-vélo) */
    generateMesocycle({
      weeklyHours = 6.5,
      recentOrangeRedCount = 0,
      extraSportSrpeRatio = 0.0
    }) {
      const tid = this.selectTidModel(weeklyHours);
      const use2To1 = recentOrangeRedCount > 2 || extraSportSrpeRatio > 0.35;
      const pattern = use2To1 ? '2:1' : '3:1';
      const volumeScales = use2To1 ? [0.90, 1.05, 0.60] : [0.85, 1.00, 1.10, 0.60];
      const maxWeeklyZ3Min = Math.min(45, Math.round(0.14 * weeklyHours * 60));

      const weeks = volumeScales.map((volScale, idx) => {
        const isDeload = idx === volumeScales.length - 1;
        let sessions;
        if (isDeload) {
          sessions = [
            { dayOffset: 1, archetype: 'SWEETSPOT_CP_EXT', includeLsct: true, volumeScale: 0.55 },
            { dayOffset: 3, archetype: 'ENDURANCE_Z1', includeLsct: false, volumeScale: 0.65 },
            { dayOffset: 5, archetype: 'ENDURANCE_Z1', includeLsct: false, volumeScale: 0.60 }
          ];
        } else if (tid.model === 'POLARIZED') {
          // 2 séances Z3 espacées >= 48h + volume Z1
          sessions = [
            { dayOffset: 1, archetype: 'VO2MAX_INTERMITTENT', includeLsct: true, volumeScale: volScale },
            { dayOffset: 2, archetype: 'ENDURANCE_Z1', includeLsct: false, volumeScale: volScale },
            { dayOffset: 4, archetype: 'VO2MAX_LONG', includeLsct: false, volumeScale: volScale },
            { dayOffset: 5, archetype: 'ENDURANCE_Z1', includeLsct: false, volumeScale: volScale },
            { dayOffset: 6, archetype: 'DURABILITY_ADVANCED', includeLsct: false, volumeScale: volScale }
          ];
        } else {
          // Pyramidal (dense ou classique)
          sessions = [
            { dayOffset: 1, archetype: 'VO2MAX_INTERMITTENT', includeLsct: true, volumeScale: volScale },
            { dayOffset: 3, archetype: 'SWEETSPOT_CP_EXT', includeLsct: false, volumeScale: volScale },
            { dayOffset: 5, archetype: 'ENDURANCE_Z1', includeLsct: false, volumeScale: volScale }
          ];
          if (weeklyHours > 5) {
            sessions.push({ dayOffset: 6, archetype: 'DURABILITY_ADVANCED', includeLsct: false, volumeScale: volScale });
          }
        }

        return {
          weekIndex: idx + 1,
          phase: isDeload ? 'DELOAD' : (idx === 0 ? 'INIT' : 'BUILD'),
          volumeScale: volScale,
          sessions
        };
      });

      return { tid, pattern, maxWeeklyZ3Min, weeks };
    },

    /** Arbre de décision le Jour J (statut Rd + rétroaction TID 14j + contraction temporelle) */
    adaptDailyWorkout({
      plannedArchetype,
      profile,
      readinessDecision,
      legsScore = 4,
      actual14dTidPct = null,
      targetTidPct = null,
      availableMin = 75,
      includeLsct = false
    }) {
      let chosen = plannedArchetype;
      let scale = 1.0;
      const notes = [];

      const isZ3 = ['VO2MAX_INTERMITTENT', 'VO2MAX_LONG', 'ANAEROBIC_WPRIME'].includes(chosen);
      const isZ2 = ['SWEETSPOT_CP_EXT', 'TORQUE_FORCE', 'OVER_UNDERS', 'DURABILITY_ADVANCED'].includes(chosen);

      // 1. Rétroaction TID 14 jours (si sorties extérieures ont saturé le budget Z3)
      if (actual14dTidPct && targetTidPct && isZ3 && actual14dTidPct.z3 > targetTidPct.z3 + 3) {
        chosen = 'ENDURANCE_Z1';
        notes.push(`Budget Z3 14j dépassé (${actual14dTidPct.z3}% vs cible ${targetTidPct.z3}%) -> bascule Z1.`);
      }

      // 2. Statut de préparation Rd
      if (readinessDecision.status === 'RED') {
        chosen = 'RECOVERY_ACTIVE';
        notes.push(`Feu ROUGE (Rd=${readinessDecision.rd}) -> Repos recommandé ou récupération active 35 min.`);
      } else if (readinessDecision.status === 'ORANGE') {
        if (isZ3) {
          chosen = legsScore <= 2 ? 'ENDURANCE_Z1' : 'SWEETSPOT_CP_EXT';
          scale = 0.70;
          notes.push(`Feu ORANGE (Rd=${readinessDecision.rd}) -> rétrogradation Z3 vers ${chosen} (-30% TiZ).`);
        } else if (isZ2) {
          scale = 0.70;
          notes.push(`Feu ORANGE (Rd=${readinessDecision.rd}) -> réduction du volume Z2 de 30%.`);
        } else {
          notes.push(`Feu ORANGE -> maintien Z1 plafonnée sous 85% LT1.`);
        }
      }

      // 3. Contraction temporelle intelligente (préserve l'intensité avant le volume)
      const shortWarmup = availableMin < 55;
      if (availableMin < 55 && chosen !== 'RECOVERY_ACTIVE') {
        scale = Math.min(scale, 0.75);
        notes.push(`Temps limité (${availableMin} min) -> échauffement 8 min + 75% du TiZ à intensité préservée.`);
      }

      const workout = this.buildWorkout(chosen, profile, {
        includeLsct: includeLsct && chosen !== 'RECOVERY_ACTIVE',
        volumeScale: scale,
        shortWarmup,
        durationMin: availableMin
      });

      return {
        preSessionDecision: { rd: readinessDecision.rd, status: readinessDecision.status, adjusted: notes.length > 0 },
        notes,
        workout
      };
    }
  };

  /* ==========================================================================
     CONTRÔLEUR D'AUTORÉGULATION INTRA-SÉANCE (BOUCLE FERMÉE FTMS 1 Hz)
     ========================================================================== */
  class IntraSessionAutoregulator {
    constructor(profile, config = {}) {
      this.profile = profile;
      this.ergCadenceFloorRpm = config.ergCadenceFloorRpm ?? 65;
      this.wbalFloorPct = config.wbalFloorPct ?? 0.15;
      this.wbalRestReadyPct = config.wbalRestReadyPct ?? 0.65;
      this.maxReductionPct = config.maxPowerReductionPct ?? 0.15;

      this.cumulativeReductionPct = 0; // Plafond -15%
      this.lowCadenceSec = 0;
      this.cadenceHist = [];
      this.lastBlockAdjustSec = -999;

      // Suivi dérive EF / FC (Z1 & Z2)
      this.efRefSamples = [];
      this.efRef = null;
      this.efRollWindow = []; // 300s (5 min)
      this.hrRollWindow = [];
      this.z1DriftAlertSec = null;
      this.z2HighHrSec = 0;
      this.restExtendedSec = 0;
      this.easySetsStreak = 0;
    }

    /** Appelé à 1 Hz pendant la séance live */
    step({
      elapsedSec,
      watts,
      hr,
      cadence,
      wbalPct,
      domain,             // 'Z1' | 'Z2' | 'Z3'
      isRecovery = false,
      plannedTargetWatts = 0,
      remainingIntervalSec = 0,
      totalIntervalSec = 1
    }) {
      this.cadenceHist.push(cadence);
      if (this.cadenceHist.length > 6) this.cadenceHist.shift();

      // A. VOIE W'bal & CADENCE (Z3 / Intervalles)
      if (!isRecovery && domain === 'Z3') {
        const drop5s = this.cadenceHist.length >= 6
          ? this.cadenceHist[0] - cadence
          : 0;

        if (cadence > 0 && cadence < this.ergCadenceFloorRpm) this.lowCadenceSec++;
        else this.lowCadenceSec = 0;

        // 1. Spirale de la mort ERG
        if (this.lowCadenceSec >= 5 || (drop5s >= 15 && cadence < 75)) {
          this.lowCadenceSec = 0;
          return {
            action: 'ERG_EMERGENCY_RECOVERY',
            newTargetWatts: Math.round(0.55 * this.profile.cp),
            reason: `Spirale ERG détectée (${cadence} RPM) -> passage immédiat en récupération.`
          };
        }

        // 2. Plancher W'bal atteint trop tôt (> 20% d'intervalle restant)
        const remRatio = totalIntervalSec > 0 ? remainingIntervalSec / totalIntervalSec : 0;
        if (wbalPct < this.wbalFloorPct && remRatio > 0.20 && (elapsedSec - this.lastBlockAdjustSec) >= 30) {
          this.lastBlockAdjustSec = elapsedSec;
          return this._applyReduction(0.05, plannedTargetWatts, `W'bal < ${Math.round(this.wbalFloorPct * 100)}% prématurément`);
        }
      }

      // 3. Reconstitution insuffisante en fin de récupération entre séries
      if (isRecovery && remainingIntervalSec <= 5 && this.restExtendedSec < 120) {
        const hrLt1 = this.profile.hrLt1 ?? 150;
        if (wbalPct < this.wbalRestReadyPct || (hr > 40 && hr > hrLt1 + 8)) {
          this.restExtendedSec += 30;
          return {
            action: 'EXTEND_REST',
            extendRestSec: 30,
            reason: `Reconstitution insuffisante (W'bal ${Math.round(wbalPct * 100)}%, FC ${hr} bpm) -> +30 s récup.`
          };
        }
      } else if (!isRecovery) {
        this.restExtendedSec = 0;
      }

      // B. VOIE DÉRIVE CARDIAQUE & EF (Z1 / Z2 après t0 = 600 s)
      if (!isRecovery && (domain === 'Z1' || domain === 'Z2') && elapsedSec >= 600 && hr > 40 && watts > 50) {
        const efInst = watts / hr;
        if (elapsedSec < 1200) {
          this.efRefSamples.push(efInst);
          this.efRef = MathUtils.mean(this.efRefSamples);
        } else if (this.efRef && this.efRef > 0) {
          this.efRollWindow.push(efInst);
          this.hrRollWindow.push(hr);
          if (this.efRollWindow.length > 300) this.efRollWindow.shift();
          if (this.hrRollWindow.length > 300) this.hrRollWindow.shift();

          if (this.efRollWindow.length >= 180) {
            const ef5m = MathUtils.mean(this.efRollWindow);
            const hr5m = MathUtils.mean(this.hrRollWindow);
            const driftPct = ((this.efRef - ef5m) / this.efRef) * 100;

            if (domain === 'Z1') {
              const hrLt1 = this.profile.hrLt1 ?? 150;
              if (driftPct >= 5.0 || hr5m > hrLt1 + 3) {
                if (this.z1DriftAlertSec === null) {
                  this.z1DriftAlertSec = elapsedSec;
                  return {
                    action: 'ALERT_THERMAL_HYDRATION',
                    reason: `Dérive EF +${driftPct.toFixed(1)}% : vérifier ventilation / hydratation.`
                  };
                }
                const persisted5m = (elapsedSec - this.z1DriftAlertSec) >= 300;
                if ((persisted5m || driftPct >= 7.0) && (elapsedSec - this.lastBlockAdjustSec) >= 300) {
                  this.lastBlockAdjustSec = elapsedSec;
                  return this._applyReduction(0.04, plannedTargetWatts, `Dérive aérobie confirmée (${driftPct.toFixed(1)}%) en Z1`);
                }
              } else {
                this.z1DriftAlertSec = null;
              }
            } else if (domain === 'Z2') {
              const hrCp = this.profile.hrCp ?? 172;
              if (hr5m > hrCp + 2) this.z2HighHrSec++;
              else this.z2HighHrSec = 0;

              if (this.z2HighHrSec >= 120 && driftPct >= 8.0 && (elapsedSec - this.lastBlockAdjustSec) >= 180) {
                this.lastBlockAdjustSec = elapsedSec;
                this.z2HighHrSec = 0;
                return this._applyReduction(0.04, plannedTargetWatts, `Glissement au-dessus de FC_CP + dérive ${driftPct.toFixed(1)}%`);
              }
            }
          }
        }
      }

      return { action: 'NONE' };
    }

    /** Voie C : Micro-check RPE en fin de série ('EASY' | 'TARGET' | 'TOO_HARD') */
    handleInterSetRpe(rating, plannedTargetWatts, rdToday = 70) {
      if (rating === 'TOO_HARD') {
        this.easySetsStreak = 0;
        if (this.cumulativeReductionPct >= 0.08) {
          return { action: 'DROP_LAST_SET', reason: 'RPE Trop dur malgré -8% cumulé -> suppression de la dernière série.' };
        }
        return this._applyReduction(0.04, plannedTargetWatts, 'Micro-check RPE : Trop dur');
      }
      if (rating === 'EASY') {
        this.easySetsStreak++;
        if (this.easySetsStreak >= 2 && rdToday >= 75) {
          return {
            action: 'SUGGEST_INCREASE',
            deltaPct: 0.03,
            newTargetWatts: Math.round(plannedTargetWatts * 1.03),
            reason: '2 séries consécutives jugées Faciles avec Rd >= 75 -> +3% proposé.'
          };
        }
      } else {
        this.easySetsStreak = 0;
      }
      return { action: 'NONE' };
    }

    _applyReduction(stepPct, plannedTargetWatts, reason) {
      if (this.cumulativeReductionPct + stepPct > this.maxReductionPct + 1e-9) {
        return {
          action: 'STOP_BLOCK',
          reason: `${reason} (plafond -${Math.round(this.maxReductionPct * 100)}% atteint -> fin du bloc).`
        };
      }
      this.cumulativeReductionPct = Math.round((this.cumulativeReductionPct + stepPct) * 1000) / 1000;
      const newTargetWatts = Math.round(plannedTargetWatts * (1 - this.cumulativeReductionPct));
      return {
        action: 'REDUCE_ERG',
        deltaPct: -stepPct,
        cumulativeReductionPct: this.cumulativeReductionPct,
        newTargetWatts,
        reason: `${reason} -> ERG ajusté -${Math.round(stepPct * 100)}% (${newTargetWatts} W).`
      };
    }
  }

  /* ==========================================================================
     SUITE DE TESTS UNITAIRES EXÉCUTABLES
     ========================================================================== */
  function runSelfTests() {
    let passed = 0;
    let failed = 0;

    function assert(cond, msg) {
      if (!cond) {
        failed++;
        console.error(`  [FAIL] ${msg}`);
      } else {
        passed++;
        console.log(`  [PASS] ${msg}`);
      }
    }

    function approx(a, b, tol, msg) {
      assert(Math.abs(a - b) <= tol, `${msg} (obtenu=${a}, attendu=${b} ±${tol})`);
    }

    const athlete = {
      massKg: 70, sex: 'M', hrRest: 48, hrMax: 192,
      hrLt1: 148, hrCp: 174, cp: 280, wPrime: 20000, lt1: 218, kappa: 1.0
    };

    console.log('\n=== TESTS UNITAIRES : CYCLING-ENGINE.JS ===\n');

    // --- TEST 1 : Module 1 (CP/W' OLS & Garde-fous) ---
    console.log('1. Module 1 — Régression CP/W\' & garde-fous');
    const trueEfforts = [180, 300, 720, 1200].map(t => ({ t, p: 280 + 20000 / t }));
    const fitOk = CapacityModel.fitCriticalPower(trueEfforts);
    assert(fitOk.accepted === true, 'Régression exacte acceptée');
    approx(fitOk.cp, 280, 0.2, 'CP estimée exacte');
    approx(fitOk.wPrime, 20000, 10, 'W\' estimé exact');
    approx(fitOk.r2, 1.0, 0.0001, 'R² = 1.0');

    const badFit = CapacityModel.fitCriticalPower([{ t: 180, p: 285 }, { t: 900, p: 281 }]);
    assert(badFit.accepted === false, 'Rejet automatique si W\' < 5000 J (efforts non maximaux)');

    // --- TEST 2 : Module 1 (W'bal O(1)) ---
    console.log('\n2. Module 1 — Cinétique W\'bal');
    const tracker = new WbalTracker(athlete, 'differential');
    for (let i = 0; i < 60; i++) tracker.step(380, 1); // +100 W * 60 s = -6000 J
    approx(tracker.wbal, 14000, 1, 'Déplétion exacte de 6000 J après 60s à CP+100W');
    for (let i = 0; i < 60; i++) tracker.step(180, 1); // Dcp = 100 W -> exp(-6000/20000)
    const expectedRec = 20000 - 6000 * Math.exp(-0.3);
    approx(tracker.wbal, expectedRec, 25, 'Reconstitution exponentielle conforme à Skiba 2015');

    // --- TEST 3 : Module 2 (Charge 3-zones, bTRIMP, EWMA & Monotonie) ---
    console.log('\n3. Module 2 — Charge 3-zones, bTRIMP, EWMA & Monotonie');
    const wattsZ1 = new Uint16Array(3600).fill(200);
    const hrZ1 = new Uint8Array(3600).fill(140);
    const load1 = LoadModel.computeSessionLoad({ watts: wattsZ1, hr: hrZ1 }, athlete, 4);
    approx(load1.zonesMin.z1, 60, 0.1, '60 min comptabilisées en Z1');
    approx(load1.eLoad3, 60, 0.2, 'eLoad3 = 60 en Z1 pur');
    assert(load1.bTrimp > 30 && load1.bTrimp < 120, `bTRIMP réaliste (${load1.bTrimp})`);
    assert(load1.sRpe === 240 && !load1.sRpeEstimated, 'sRPE = 4 x 60 = 240');

    const flatDays = Array.from({ length: 14 }, (_, i) => ({
      date: `2026-12-${String(i + 1).padStart(2, '0')}`, sRpe: 300, bTrimp: 70, z3Min: 0
    }));
    const dynFlat = LoadModel.computeLoadDynamics(flatDays);
    assert(dynFlat[13].monotony7 > 2.0 && dynFlat[13].monotonyAlert, 'Alerte monotonie déclenchée sur charge identique 7j');

    // --- TEST 4 : Module 3 (Durabilité, Découplage Pw:Hr & MMP Frais vs Fatigué) ---
    console.log('\n4. Module 3 — Durabilité & Découplage aérobie');
    const durN = 5400; // 90 min
    const durW = new Uint16Array(durN).fill(200); // ~1080 kJ => 15.4 kJ/kg
    const durHr = new Uint8Array(durN);
    for (let i = 0; i < durN; i++) durHr[i] = i < 3000 ? 140 : 150;
    const dec = DurabilityModel.computeDecoupling({ watts: durW, hr: durHr }, athlete);
    assert(dec.eligible === true, 'Sortie 90 min Z1 éligible au découplage');
    approx(dec.decouplingPct, 6.67, 0.15, 'Découplage exact ~6.67% lorsque FC passe de 140 à 150 bpm');

    // Injection d'un effort 60s frais (350W) et d'un effort 60s fatigué après >= 15 kJ/kg (315W)
    const durW2 = new Uint16Array(6000).fill(200);
    for (let i = 100; i < 160; i++) durW2[i] = 350;   // Frais (< 10 kJ/kg)
    for (let i = 5400; i < 5460; i++) durW2[i] = 315; // Fatigué (> 15 kJ/kg)
    const mmpRes = DurabilityModel.computeFreshVsFatiguedMmp(durW2, athlete.massKg, [60], 15);
    approx(mmpRes.fresh[60], 350, 0.5, 'MMP 60s frais = 350 W');
    approx(mmpRes.fatigued[60], 315, 0.5, 'MMP 60s fatigué = 315 W');
    approx(mmpRes.resilienceRatio[60], 90.0, 0.5, 'Indice de résilience DR_60 = 90%');

    // --- TEST 5 : Module 4 (Filtre RR, Mini-LSCT & Paradoxe parasympathique) ---
    console.log('\n5. Module 4 — Filtre RR, Mini-LSCT & Paradoxe parasympathique');
    const rrSample = Array.from({ length: 40 }, (_, i) => (i % 2 === 0 ? 750 : 780));
    rrSample[10] = 1650; // Artefact ectopique
    const rrFiltered = ReadinessModel.filterRR(rrSample);
    assert(rrFiltered.clean.length === 39, 'Artefact RR isolé correctement rejeté');
    const hrvRes = ReadinessModel.computeLnRmssd(rrSample);
    assert(hrvRes.lnRmssd !== null && hrvRes.lnRmssd > 3.0, `ln(rMSSD) valide (${hrvRes.lnRmssd})`);

    const lsctBaseline = [
      { hrSub: 152, rpeSub: 4.0, hrr60: 32 },
      { hrSub: 150, rpeSub: 4.0, hrr60: 34 },
      { hrSub: 151, rpeSub: 4.5, hrr60: 31 },
      { hrSub: 153, rpeSub: 4.0, hrr60: 33 },
      { hrSub: 149, rpeSub: 3.5, hrr60: 35 }
    ];
    const lsctParadox = ReadinessModel.evaluateMiniLsct({ hrSub: 145, rpeSub: 5.5, hrr60: 30 }, lsctBaseline, -1.2);
    assert(lsctParadox.overreachingAlert === true && lsctParadox.zLsct < 0, 'Paradoxe parasympathique détecté (FC basse + RPE haut -> zLsct négatif)');

    const lsctAdapt = ReadinessModel.evaluateMiniLsct({ hrSub: 145, rpeSub: 3.2, hrr60: 38 }, lsctBaseline, 0.4);
    assert(lsctAdapt.overreachingAlert === false && lsctAdapt.zLsct > 0.8, 'Adaptation positive correctement identifiée (FC basse + RPE bas -> zLsct positif)');

    // --- TEST 6 : Module 5 (Score Rd, Vetos & Détecteur d'adaptation) ---
    console.log('\n6. Module 5 — Score Rd, Vetos & Détecteur d\'adaptation');
    const subjBase = [3.8, 4.0, 3.7, 4.1, 3.9, 4.0, 3.8, 3.9];
    const decVeto = DecisionEngine.computeReadinessDecision({
      subjScoreToday: 2.5, subjBaseline28d: subjBase, lsctEval: lsctAdapt, daysSinceLsct: 0, zAtl: 0, zAtlZ3: 0
    });
    assert(decVeto.status === 'RED' && decVeto.vetoes.includes('VETO_SUBJECTIVE_LOW'), 'Veto subjectif force le feu ROUGE');

    const decGreen = DecisionEngine.computeReadinessDecision({
      subjScoreToday: 4.2, subjBaseline28d: subjBase, lsctEval: lsctAdapt, daysSinceLsct: 1, zAtl: 0.2, zAtlZ3: 0
    });
    assert(decGreen.status === 'GREEN' && decGreen.rd >= 70, `Feu VERT validé (Rd=${decGreen.rd})`);

    const adaptCheck = DecisionEngine.detectAdaptation({
      mmpPoints: [{ t: 240, p: 380 }, { t: 900, p: 315 }], // Nettement > courbe 280/20000
      currentProfile: athlete,
      recentLsctEvals: [
        { dateIso: '2026-12-10T08:00:00Z', zFc: -1.1, zRpe: -0.5, zSubj: 0.2, overreachingAlert: false },
        { dateIso: '2026-12-18T08:00:00Z', zFc: -1.3, zRpe: -0.6, zSubj: 0.3, overreachingAlert: false }
      ]
    });
    assert(adaptCheck.adaptationDetected && adaptCheck.signals.length === 2, 'Double signal d\'adaptation détecté (MMP + 2 Mini-LSCT)');

    // --- TEST 7 : Module 6 (Solveur 30/30, Mésocycle 2:1 & Adaptation Jour J) ---
    console.log('\n7. Module 6 — Solveur 30/30 W\'bal & Moteur de prescription');
    const solved3030 = PrescriptionEngine.solveIntermittentPower({
      profile: athlete, reps: 10, onSec: 30, offSec: 30, offPctCp: 0.55, targetWbalFloorPct: 0.30
    });
    approx(solved3030.verifiedFloorPct, 0.30, 0.005, `Solveur 30/30 calibre P_on=${solved3030.onWatts} W pour W'bal min = 30%`);

    const meso21 = PrescriptionEngine.generateMesocycle({ weeklyHours: 6.5, extraSportSrpeRatio: 0.40 });
    assert(meso21.pattern === '2:1' && meso21.tid.model === 'PYRAMIDAL_CLASSIC', 'Bascule automatique en 2:1 si forte charge extra-vélo');

    const dayOrange = PrescriptionEngine.adaptDailyWorkout({
      plannedArchetype: 'VO2MAX_INTERMITTENT',
      profile: athlete,
      readinessDecision: { rd: 55, status: 'ORANGE' },
      legsScore: 3
    });
    assert(dayOrange.workout.archetype === 'SWEETSPOT_CP_EXT', 'Feu ORANGE rétrograde Z3 en Sweet Spot court');

    // --- TEST 8 : Autorégulation intra-séance (Spirale ERG, W'bal, Dérive EF) ---
    console.log('\n8. Module 6 — Autorégulation intra-séance FTMS');
    const autoReg = new IntraSessionAutoregulator(athlete);
    let spiraleEvt = { action: 'NONE' };
    for (let s = 1; s <= 6; s++) {
      spiraleEvt = autoReg.step({
        elapsedSec: 700 + s, watts: 370, hr: 175, cadence: 58, wbalPct: 0.40,
        domain: 'Z3', plannedTargetWatts: 370, remainingIntervalSec: 120, totalIntervalSec: 240
      });
      if (spiraleEvt.action !== 'NONE') break;
    }
    assert(spiraleEvt.action === 'ERG_EMERGENCY_RECOVERY', 'Spirale de la mort ERG stoppée après 5 s < 65 RPM');

    const autoWbal = new IntraSessionAutoregulator(athlete);
    const wbalEvt = autoWbal.step({
      elapsedSec: 900, watts: 370, hr: 178, cadence: 92, wbalPct: 0.12,
      domain: 'Z3', plannedTargetWatts: 370, remainingIntervalSec: 90, totalIntervalSec: 240
    });
    assert(wbalEvt.action === 'REDUCE_ERG' && wbalEvt.newTargetWatts === 352, 'Plancher W\'bal < 15% déclenche -5% ERG');

    const autoDrift = new IntraSessionAutoregulator(athlete);
    // Calibre EF_ref sur [600..1200) à 200W / 140bpm
    for (let s = 600; s < 1200; s++) {
      autoDrift.step({ elapsedSec: s, watts: 200, hr: 140, cadence: 88, wbalPct: 1, domain: 'Z1', plannedTargetWatts: 200 });
    }
    let driftAlert = null, driftReduce = null;
    // Simule ensuite une dérive de 8% (200W / 153bpm)
    for (let s = 1200; s < 1520; s++) {
      const ev = autoDrift.step({ elapsedSec: s, watts: 200, hr: 153, cadence: 88, wbalPct: 1, domain: 'Z1', plannedTargetWatts: 200 });
      if (ev.action === 'ALERT_THERMAL_HYDRATION') driftAlert = ev;
      if (ev.action === 'REDUCE_ERG') driftReduce = ev;
    }
    assert(driftAlert !== null && driftReduce !== null && driftReduce.newTargetWatts === 192, 'Dérive EF > 7% en Z1 déclenche alerte thermique puis -4% ERG');

    console.log(`\n=== BILAN : ${passed} réussis, ${failed} échoués ===\n`);
    if (failed > 0 && typeof process !== 'undefined' && process.exit) process.exit(1);
    return { passed, failed };
  }

  const api = {
    MathUtils,
    CapacityModel,
    WbalTracker,
    LoadModel,
    DurabilityModel,
    ReadinessModel,
    DecisionEngine,
    PrescriptionEngine,
    IntraSessionAutoregulator,
    runSelfTests
  };

  // Auto-exécution des tests si lancé directement via `node cycling-engine.js`
  if (typeof require !== 'undefined' && typeof module !== 'undefined' && require.main === module) {
    runSelfTests();
  }

  return api;
});
