/**
 * ============================================================================
 * HUB-CHARTS.JS — Graphiques Canvas interactifs pour l'onglet Hub & Historique
 * ============================================================================
 * 1. Courbe Puissance-Durée (axe log) : Frais (<10 kJ/kg) vs Fatigué (>=15 kJ/kg)
 * 2. Évolution CTL / ATL (sRPE ou bTRIMP) + ATL Z3 + alertes Monotonie
 * 3. Tendance Mini-LSCT (FC_sub / RPE_sub ou EF / HRR60 / ln(rMSSD))
 * ============================================================================
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.HubCharts = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DURATIONS = [5, 15, 60, 180, 300, 720, 1200];
  const DUR_LABELS = { 5: '5s', 15: '15s', 60: '1m', 180: '3m', 300: '5m', 720: '12m', 1200: '20m' };

  const THEME = {
    bg: '#070b14',
    grid: 'rgba(148, 163, 184, 0.14)',
    axis: '#64748b',
    text: '#cbd5e1',
    muted: '#94a3b8',
    tooltipBg: 'rgba(15, 23, 42, 0.96)',
    tooltipBorder: '#475569',
    fresh: '#38bdf8',
    fatigued: '#f59e0b',
    model: 'rgba(168, 85, 247, 0.75)',
    ctl: '#38bdf8',
    atl: '#f59e0b',
    z3: '#f87171',
    hr: '#f87171',
    rpe: '#facc15',
    ef: '#22c55e',
    hrr: '#38bdf8',
    hrv: '#a855f7'
  };

  /* ---------- Utilitaires Canvas HiDPI & Tooltip ---------- */
  function setupCanvas(canvas) {
    const rect = canvas.getBoundingClientRect();
    const w = Math.floor(rect.width);
    const h = Math.floor(rect.height);
    if (w < 20 || h < 20) return null;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
      canvas.width = Math.floor(w * dpr);
      canvas.height = Math.floor(h * dpr);
    }
    const ctx = canvas.getContext('2d');
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    return { ctx, W: w, H: h };
  }

  function drawEmpty(ctx, W, H, msg) {
    ctx.fillStyle = THEME.bg;
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = THEME.muted;
    ctx.font = '600 13px "Segoe UI", system-ui, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, W / 2, H / 2);
  }

  function drawTooltip(ctx, W, H, anchorX, anchorY, title, lines) {
    ctx.save();
    ctx.font = '700 12px "Segoe UI", system-ui, sans-serif';
    let maxW = ctx.measureText(title).width;
    ctx.font = '600 11.5px "Segoe UI", system-ui, sans-serif';
    for (const l of lines) {
      const tw = ctx.measureText(l.text).width + (l.color ? 14 : 0);
      if (tw > maxW) maxW = tw;
    }

    const padX = 11, padY = 9, lineH = 17;
    const boxW = maxW + padX * 2;
    const boxH = padY * 2 + 19 + lines.length * lineH;

    let bx = anchorX + 14;
    if (bx + boxW > W - 8) bx = anchorX - boxW - 14;
    bx = Math.max(8, Math.min(W - boxW - 8, bx));

    let by = anchorY - boxH / 2;
    by = Math.max(8, Math.min(H - boxH - 8, by));

    ctx.fillStyle = THEME.tooltipBg;
    ctx.strokeStyle = THEME.tooltipBorder;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.roundRect(bx, by, boxW, boxH, 8);
    ctx.fill();
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#f8fafc';
    ctx.font = '700 12px "Segoe UI", system-ui, sans-serif';
    ctx.fillText(title, bx + padX, by + padY);

    ctx.font = '600 11.5px "Segoe UI", system-ui, sans-serif';
    lines.forEach((l, idx) => {
      const ly = by + padY + 20 + idx * lineH;
      let tx = bx + padX;
      if (l.color) {
        ctx.fillStyle = l.color;
        ctx.beginPath();
        ctx.arc(tx + 4, ly + 6, 3.5, 0, Math.PI * 2);
        ctx.fill();
        tx += 13;
      }
      ctx.fillStyle = l.dim ? THEME.muted : '#e2e8f0';
      ctx.fillText(l.text, tx, ly);
    });
    ctx.restore();
  }

  function attachHover(canvas, onMove, onLeave) {
    if (canvas._hubHoverBound) return;
    canvas._hubHoverBound = true;
    canvas.addEventListener('mousemove', (e) => {
      const rect = canvas.getBoundingClientRect();
      onMove(e.clientX - rect.left, e.clientY - rect.top);
    });
    canvas.addEventListener('mouseleave', () => onLeave());
  }

  /* ==========================================================================
     GRAPHIQUE 1 : COURBE PUISSANCE-DURÉE (FRAIS VS FATIGUÉ >= 15 kJ/kg)
     ========================================================================== */
  class PowerDurationChart {
    constructor(canvas) {
      this.canvas = canvas;
      this.state = { mmpList: [], profile: null, windowDays: 60 };
      this.hoverIdx = -1;
      this.mouseY = 0;
      this.points = [];

      attachHover(
        canvas,
        (mx, my) => {
          this.mouseY = my;
          if (!this.points.length) return;
          let best = -1, bestDist = Infinity;
          this.points.forEach((p, idx) => {
            const d = Math.abs(p.x - mx);
            if (d < bestDist) { bestDist = d; best = idx; }
          });
          this.hoverIdx = bestDist < 55 ? best : -1;
          this.render();
        },
        () => { this.hoverIdx = -1; this.render(); }
      );
    }

    setData(mmpList, profile, windowDays = 60) {
      this.state = { mmpList: mmpList || [], profile, windowDays };
      this.render();
    }

    render() {
      const env = setupCanvas(this.canvas);
      if (!env) return;
      const { ctx, W, H } = env;
      const { mmpList, profile, windowDays } = this.state;

      const cutMs = windowDays > 0 ? Date.now() - windowDays * 86400000 : 0;
      const filtered = mmpList.filter(m => new Date(m.dateIso).getTime() >= cutMs);

      const bestFresh = {};
      const bestFatigued = {};
      for (const d of DURATIONS) { bestFresh[d] = 0; bestFatigued[d] = 0; }

      for (const m of filtered) {
        for (const d of DURATIONS) {
          const vf = m.fresh?.[d] || 0;
          const vt = m.fatigued?.[d] || 0;
          if (vf > bestFresh[d]) bestFresh[d] = vf;
          if (vt > bestFatigued[d]) bestFatigued[d] = vt;
        }
      }

      const hasAny = DURATIONS.some(d => bestFresh[d] > 0 || bestFatigued[d] > 0);
      if (!hasAny || !profile) {
        this.points = [];
        drawEmpty(ctx, W, H, 'Enregistre ou importe des séances pour tracer la courbe Puissance-Durée (Frais vs Fatigué).');
        return;
      }

      ctx.fillStyle = THEME.bg;
      ctx.fillRect(0, 0, W, H);

      const pad = { top: 20, right: 20, bottom: 32, left: 50 };
      const plotW = W - pad.left - pad.right;
      const plotH = H - pad.top - pad.bottom;

      const logMin = Math.log10(DURATIONS[0]);
      const logMax = Math.log10(DURATIONS[DURATIONS.length - 1]);
      const xOfDur = (d) => pad.left + ((Math.log10(d) - logMin) / (logMax - logMin)) * plotW;

      const modelAt = (d) => (d >= 60 ? profile.cp + profile.wPrime / d : null);
      const maxVal = Math.max(
        profile.cp * 1.6,
        ...DURATIONS.map(d => Math.max(bestFresh[d], bestFatigued[d], modelAt(d) || 0))
      );
      const yMax = Math.ceil(maxVal / 50) * 50 + 25;
      const yOfW = (w) => pad.top + plotH - (w / yMax) * plotH;

      // Grille horizontale
      ctx.strokeStyle = THEME.grid;
      ctx.lineWidth = 1;
      ctx.font = '600 11px "Segoe UI", system-ui, sans-serif';
      ctx.fillStyle = THEME.muted;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      const yTicks = 5;
      for (let i = 0; i <= yTicks; i++) {
        const val = Math.round((yMax / yTicks) * i);
        const y = yOfW(val);
        ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();
        ctx.fillText(`${val} W`, pad.left - 8, y);
      }

      // Grille verticale (durées log)
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      for (const d of DURATIONS) {
        const x = xOfDur(d);
        ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, pad.top + plotH); ctx.stroke();
        ctx.fillText(DUR_LABELS[d], x, pad.top + plotH + 8);
      }

      // Lignes de référence CP et LT1
      const drawRef = (watts, label, color) => {
        if (!watts || watts > yMax) return;
        const y = yOfW(watts);
        ctx.save();
        ctx.setLineDash([4, 4]);
        ctx.strokeStyle = color;
        ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();
        ctx.fillStyle = color;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'bottom';
        ctx.font = '700 10.5px "Segoe UI", system-ui, sans-serif';
        ctx.fillText(`${label} ${watts} W`, W - pad.right - 4, y - 3);
        ctx.restore();
      };
      drawRef(profile.cp, 'CP', 'rgba(248, 113, 113, 0.75)');
      drawRef(profile.lt1, 'LT1', 'rgba(56, 189, 248, 0.55)');

      // Courbe théorique CP + W'/t (de 180s à 1200s)
      ctx.save();
      ctx.setLineDash([6, 4]);
      ctx.strokeStyle = THEME.model;
      ctx.lineWidth = 2;
      ctx.beginPath();
      for (let step = 0; step <= 40; step++) {
        const d = 180 * Math.pow(1200 / 180, step / 40);
        const pw = profile.cp + profile.wPrime / d;
        const x = xOfDur(d), y = yOfW(Math.min(yMax, pw));
        if (step === 0) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      ctx.stroke();
      ctx.restore();

      // Prépare les points interactifs
      this.points = DURATIONS.map(d => ({
        d,
        x: xOfDur(d),
        fresh: bestFresh[d],
        fatigued: bestFatigued[d],
        yFresh: bestFresh[d] > 0 ? yOfW(bestFresh[d]) : null,
        yFatigued: bestFatigued[d] > 0 ? yOfW(bestFatigued[d]) : null,
        model: d >= 180 ? Math.round(profile.cp + profile.wPrime / d) : null
      }));

      // Zone ombrée de perte de durabilité (entre Frais et Fatigué)
      const bothPts = this.points.filter(p => p.fresh > 0 && p.fatigued > 0);
      if (bothPts.length >= 2) {
        ctx.fillStyle = 'rgba(245, 158, 11, 0.14)';
        ctx.beginPath();
        bothPts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.yFresh) : ctx.lineTo(p.x, p.yFresh)));
        for (let i = bothPts.length - 1; i >= 0; i--) ctx.lineTo(bothPts[i].x, bothPts[i].yFatigued);
        ctx.closePath();
        ctx.fill();
      }

      // Tracé des deux enveloppes
      const drawSeries = (key, yKey, color) => {
        const valid = this.points.filter(p => p[key] > 0);
        if (valid.length === 0) return;
        ctx.strokeStyle = color;
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        valid.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p[yKey]) : ctx.lineTo(p.x, p[yKey])));
        ctx.stroke();

        for (const p of valid) {
          ctx.fillStyle = THEME.bg;
          ctx.strokeStyle = color;
          ctx.lineWidth = 2.2;
          ctx.beginPath();
          ctx.arc(p.x, p[yKey], 4.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.stroke();
        }
      };

      drawSeries('fresh', 'yFresh', THEME.fresh);
      drawSeries('fatigued', 'yFatigued', THEME.fatigued);

      // Survol interactif
      if (this.hoverIdx >= 0 && this.points[this.hoverIdx]) {
        const p = this.points[this.hoverIdx];
        ctx.save();
        ctx.strokeStyle = 'rgba(255, 255, 255, 0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(p.x, pad.top); ctx.lineTo(p.x, pad.top + plotH); ctx.stroke();
        ctx.restore();

        if (p.yFresh !== null) {
          ctx.fillStyle = THEME.fresh;
          ctx.beginPath(); ctx.arc(p.x, p.yFresh, 6, 0, Math.PI * 2); ctx.fill();
        }
        if (p.yFatigued !== null) {
          ctx.fillStyle = THEME.fatigued;
          ctx.beginPath(); ctx.arc(p.x, p.yFatigued, 6, 0, Math.PI * 2); ctx.fill();
        }

        const mass = profile.massKg || 70;
        const lines = [];
        if (p.fresh > 0) lines.push({ color: THEME.fresh, text: `Frais (<10 kJ/kg) : ${p.fresh} W (${(p.fresh / mass).toFixed(2)} W/kg)` });
        if (p.fatigued > 0) lines.push({ color: THEME.fatigued, text: `Fatigué (≥15 kJ/kg) : ${p.fatigued} W (${(p.fatigued / mass).toFixed(2)} W/kg)` });
        if (p.fresh > 0 && p.fatigued > 0) {
          const dr = ((p.fatigued / p.fresh) * 100).toFixed(1);
          const diff = (p.fatigued - p.fresh).toFixed(0);
          lines.push({ text: `Résilience DR : ${dr} % (${diff} W)` });
        }
        if (p.model !== null) lines.push({ color: THEME.model, text: `Modèle CP/W' : ${p.model} W`, dim: true });

        drawTooltip(ctx, W, H, p.x, p.yFresh ?? this.mouseY, `Durée : ${DUR_LABELS[p.d]} (${p.d} s)`, lines);
      }
    }
  }

  /* ==========================================================================
     GRAPHIQUE 2 : ÉVOLUTION CTL / ATL (sRPE ou bTRIMP) & ATL Z3
     ========================================================================== */
  class LoadDynamicsChart {
    constructor(canvas) {
      this.canvas = canvas;
      this.state = { dynamics: [], metric: 'sRpe', rangeDays: 60 };
      this.hoverIdx = -1;
      this.slice = [];
      this.xs = [];

      attachHover(
        canvas,
        (mx) => {
          if (!this.xs.length) return;
          let best = -1, bestDist = Infinity;
          this.xs.forEach((x, idx) => {
            const d = Math.abs(x - mx);
            if (d < bestDist) { bestDist = d; best = idx; }
          });
          this.hoverIdx = bestDist < 40 ? best : -1;
          this.render();
        },
        () => { this.hoverIdx = -1; this.render(); }
      );
    }

    setData(dynamics, metric = 'sRpe', rangeDays = 60) {
      this.state = { dynamics: dynamics || [], metric, rangeDays };
      this.render();
    }

    render() {
      const env = setupCanvas(this.canvas);
      if (!env) return;
      const { ctx, W, H } = env;
      const { dynamics, metric, rangeDays } = this.state;

      const slice = rangeDays > 0 ? dynamics.slice(-rangeDays) : dynamics;
      this.slice = slice;
      if (slice.length < 2) {
        this.xs = [];
        drawEmpty(ctx, W, H, 'Au moins 2 jours d’historique sont nécessaires pour tracer CTL / ATL / Z3.');
        return;
      }

      ctx.fillStyle = THEME.bg;
      ctx.fillRect(0, 0, W, H);

      const pad = { top: 20, right: 48, bottom: 32, left: 48 };
      const plotW = W - pad.left - pad.right;
      const plotH = H - pad.top - pad.bottom;

      const ctlKey = metric === 'bTrimp' ? 'ctlHr' : 'ctlSrpe';
      const atlKey = metric === 'bTrimp' ? 'atlHr' : 'atlSrpe';

      const maxLoad = Math.max(20, ...slice.map(d => Math.max(d[ctlKey], d[atlKey]))) * 1.15;
      const maxZ3 = Math.max(6, ...slice.map(d => Math.max(d.atlZ3, d.ctlZ3))) * 1.25;

      const xOf = (i) => pad.left + (i / (slice.length - 1)) * plotW;
      const yLoad = (v) => pad.top + plotH - (v / maxLoad) * plotH;
      const yZ3 = (v) => pad.top + plotH - (v / maxZ3) * plotH;
      this.xs = slice.map((_, i) => xOf(i));

      // Grille horizontale + double axe Y
      ctx.strokeStyle = THEME.grid;
      ctx.lineWidth = 1;
      ctx.font = '600 10.5px "Segoe UI", system-ui, sans-serif';
      for (let i = 0; i <= 4; i++) {
        const frac = i / 4;
        const y = pad.top + plotH * (1 - frac);
        ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();

        ctx.fillStyle = THEME.ctl;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(Math.round(maxLoad * frac), pad.left - 8, y);

        ctx.fillStyle = THEME.z3;
        ctx.textAlign = 'left';
        ctx.fillText(`${(maxZ3 * frac).toFixed(1)}m`, W - pad.right + 6, y);
      }

      // Axe X (dates espacées)
      ctx.fillStyle = THEME.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const stepLabels = Math.max(1, Math.floor(slice.length / 6));
      for (let i = 0; i < slice.length; i += stepLabels) {
        ctx.fillText(slice[i].date.slice(5), this.xs[i], pad.top + plotH + 8);
      }
      if ((slice.length - 1) % stepLabels !== 0) {
        ctx.fillText(slice[slice.length - 1].date.slice(5), this.xs[slice.length - 1], pad.top + plotH + 8);
      }

      // Aire subtile sous ATL Z3 (axe droit)
      ctx.fillStyle = 'rgba(248, 113, 113, 0.12)';
      ctx.beginPath();
      ctx.moveTo(this.xs[0], pad.top + plotH);
      slice.forEach((d, i) => ctx.lineTo(this.xs[i], yZ3(d.atlZ3)));
      ctx.lineTo(this.xs[slice.length - 1], pad.top + plotH);
      ctx.closePath();
      ctx.fill();

      // Courbe ATL Z3
      ctx.strokeStyle = THEME.z3;
      ctx.lineWidth = 1.8;
      ctx.setLineDash([4, 3]);
      ctx.beginPath();
      slice.forEach((d, i) => (i === 0 ? ctx.moveTo(this.xs[i], yZ3(d.atlZ3)) : ctx.lineTo(this.xs[i], yZ3(d.atlZ3))));
      ctx.stroke();
      ctx.setLineDash([]);

      // Courbe ATL (aiguë 7j)
      ctx.strokeStyle = THEME.atl;
      ctx.lineWidth = 2;
      ctx.beginPath();
      slice.forEach((d, i) => (i === 0 ? ctx.moveTo(this.xs[i], yLoad(d[atlKey])) : ctx.lineTo(this.xs[i], yLoad(d[atlKey]))));
      ctx.stroke();

      // Courbe CTL (chronique 42j)
      ctx.strokeStyle = THEME.ctl;
      ctx.lineWidth = 2.6;
      ctx.beginPath();
      slice.forEach((d, i) => (i === 0 ? ctx.moveTo(this.xs[i], yLoad(d[ctlKey])) : ctx.lineTo(this.xs[i], yLoad(d[ctlKey]))));
      ctx.stroke();

      // Marqueurs d'alerte Monotonie (> 2.0)
      slice.forEach((d, i) => {
        if (!d.monotonyAlert) return;
        ctx.fillStyle = '#ef4444';
        ctx.beginPath();
        ctx.arc(this.xs[i], pad.top + 6, 3.5, 0, Math.PI * 2);
        ctx.fill();
      });

      // Survol interactif
      if (this.hoverIdx >= 0 && slice[this.hoverIdx]) {
        const d = slice[this.hoverIdx];
        const x = this.xs[this.hoverIdx];

        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(x, pad.top); ctx.lineTo(x, pad.top + plotH); ctx.stroke();
        ctx.restore();

        const dot = (y, color) => {
          ctx.fillStyle = color;
          ctx.beginPath(); ctx.arc(x, y, 4.8, 0, Math.PI * 2); ctx.fill();
        };
        dot(yLoad(d[ctlKey]), THEME.ctl);
        dot(yLoad(d[atlKey]), THEME.atl);
        dot(yZ3(d.atlZ3), THEME.z3);

        const unit = metric === 'bTrimp' ? 'bTRIMP' : 'sRPE';
        const lines = [
          { color: THEME.ctl, text: `CTL (42j ${unit}) : ${d[ctlKey]}` },
          { color: THEME.atl, text: `ATL (7j ${unit}) : ${d[atlKey]}` },
          { color: THEME.z3, text: `ATL Z3 (7j) : ${d.atlZ3} min/j (z=${d.zAtlZ3})` },
          { text: `Rampe 7j CTL : ${d.ramp7Ctl >= 0 ? '+' : ''}${d.ramp7Ctl}` },
          { text: `Monotonie 7j : ${d.monotony7}${d.monotonyAlert ? ' [ALERTE]' : ''}`, dim: !d.monotonyAlert }
        ];
        drawTooltip(ctx, W, H, x, yLoad(d[ctlKey]), `Date : ${d.date}`, lines);
      }
    }
  }

  /* ==========================================================================
     GRAPHIQUE 3 : TENDANCE MINI-LSCT (PARADOXE FC/RPE & EF/HRR60/HRV)
     ========================================================================== */
  class LsctTrendChart {
    constructor(canvas) {
      this.canvas = canvas;
      this.state = { tests: [], viewMode: 'paradox' }; // 'paradox' | 'recovery'
      this.hoverIdx = -1;
      this.pts = [];

      attachHover(
        canvas,
        (mx) => {
          if (!this.pts.length) return;
          let best = -1, bestDist = Infinity;
          this.pts.forEach((p, idx) => {
            const d = Math.abs(p.x - mx);
            if (d < bestDist) { bestDist = d; best = idx; }
          });
          this.hoverIdx = bestDist < 55 ? best : -1;
          this.render();
        },
        () => { this.hoverIdx = -1; this.render(); }
      );
    }

    setData(tests, viewMode = 'paradox') {
      const sorted = [...(tests || [])].sort((a, b) => a.dateIso.localeCompare(b.dateIso));
      this.state = { tests: sorted, viewMode };
      this.render();
    }

    render() {
      const env = setupCanvas(this.canvas);
      if (!env) return;
      const { ctx, W, H } = env;
      const { tests, viewMode } = this.state;

      if (tests.length === 0) {
        this.pts = [];
        drawEmpty(ctx, W, H, 'Effectue un échauffement Mini-LSCT pour suivre FC_sub, RPE, EF et HRR60 dans le temps.');
        return;
      }

      ctx.fillStyle = THEME.bg;
      ctx.fillRect(0, 0, W, H);

      const pad = { top: 22, right: 48, bottom: 32, left: 50 };
      const plotW = W - pad.left - pad.right;
      const plotH = H - pad.top - pad.bottom;

      const xOf = (i) => tests.length === 1 ? pad.left + plotW / 2 : pad.left + (i / (tests.length - 1)) * plotW;

      // Définition des 2 séries selon la vue choisie
      let leftVals, rightVals, leftMin, leftMax, rightMin, rightMax, leftColor, rightColor, leftUnit, rightUnit;
      if (viewMode === 'paradox') {
        leftVals = tests.map(t => t.hrSub);
        rightVals = tests.map(t => t.rpeSub);
        leftMin = Math.floor((Math.min(...leftVals) - 6) / 5) * 5;
        leftMax = Math.ceil((Math.max(...leftVals) + 6) / 5) * 5;
        rightMin = 1;
        rightMax = 10;
        leftColor = THEME.hr;
        rightColor = THEME.rpe;
        leftUnit = ' bpm';
        rightUnit = '/10';
      } else {
        leftVals = tests.map(t => t.efLsct);
        rightVals = tests.map(t => t.hrr60);
        leftMin = Math.max(0.5, Math.floor((Math.min(...leftVals) - 0.12) * 10) / 10);
        leftMax = Math.ceil((Math.max(...leftVals) + 0.12) * 10) / 10;
        rightMin = Math.max(0, Math.floor((Math.min(...rightVals) - 8) / 5) * 5);
        rightMax = Math.ceil((Math.max(...rightVals) + 8) / 5) * 5;
        leftColor = THEME.ef;
        rightColor = THEME.hrr;
        leftUnit = '';
        rightUnit = ' bpm';
      }

      const yLeft = (v) => pad.top + plotH - ((v - leftMin) / Math.max(0.01, leftMax - leftMin)) * plotH;
      const yRight = (v) => pad.top + plotH - ((v - rightMin) / Math.max(0.01, rightMax - rightMin)) * plotH;

      // Bande de baseline mu ± 1 sigma sur la métrique principale (axe gauche)
      if (leftVals.length >= 3) {
        const mean = leftVals.reduce((s, v) => s + v, 0) / leftVals.length;
        const sd = Math.sqrt(leftVals.reduce((s, v) => s + (v - mean) ** 2, 0) / (leftVals.length - 1));
        const yTop = Math.max(pad.top, yLeft(mean + sd));
        const yBot = Math.min(pad.top + plotH, yLeft(mean - sd));
        ctx.fillStyle = viewMode === 'paradox' ? 'rgba(248, 113, 113, 0.08)' : 'rgba(34, 197, 94, 0.08)';
        ctx.fillRect(pad.left, yTop, plotW, yBot - yTop);
      }

      // Grille & axes Y
      ctx.strokeStyle = THEME.grid;
      ctx.lineWidth = 1;
      ctx.font = '600 10.5px "Segoe UI", system-ui, sans-serif';
      for (let i = 0; i <= 4; i++) {
        const frac = i / 4;
        const y = pad.top + plotH * (1 - frac);
        ctx.beginPath(); ctx.moveTo(pad.left, y); ctx.lineTo(W - pad.right, y); ctx.stroke();

        const lv = leftMin + (leftMax - leftMin) * frac;
        const rv = rightMin + (rightMax - rightMin) * frac;
        ctx.fillStyle = leftColor;
        ctx.textAlign = 'right';
        ctx.textBaseline = 'middle';
        ctx.fillText(`${viewMode === 'paradox' ? Math.round(lv) : lv.toFixed(2)}${leftUnit}`, pad.left - 6, y);

        ctx.fillStyle = rightColor;
        ctx.textAlign = 'left';
        ctx.fillText(`${Math.round(rv)}${rightUnit}`, W - pad.right + 6, y);
      }

      this.pts = tests.map((t, i) => ({
        t,
        x: xOf(i),
        yl: yLeft(leftVals[i]),
        yr: yRight(rightVals[i])
      }));

      // Dates sur axe X
      ctx.fillStyle = THEME.muted;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      const step = Math.max(1, Math.floor(tests.length / 6));
      this.pts.forEach((p, i) => {
        if (i % step === 0 || i === this.pts.length - 1) {
          ctx.fillText(p.t.dateIso.slice(5, 10), p.x, pad.top + plotH + 8);
        }
      });

      // Courbe droite (RPE ou HRR60)
      if (this.pts.length >= 2) {
        ctx.strokeStyle = rightColor;
        ctx.lineWidth = 2;
        ctx.setLineDash([5, 3]);
        ctx.beginPath();
        this.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.yr) : ctx.lineTo(p.x, p.yr)));
        ctx.stroke();
        ctx.setLineDash([]);

        // Courbe gauche (FC_sub ou EF_LSCT)
        ctx.strokeStyle = leftColor;
        ctx.lineWidth = 2.6;
        ctx.beginPath();
        this.pts.forEach((p, i) => (i === 0 ? ctx.moveTo(p.x, p.yl) : ctx.lineTo(p.x, p.yl)));
        ctx.stroke();
      }

      // Points + halos statut (Overreaching rouge / Adaptation vert)
      for (const p of this.pts) {
        if (p.t.overreachingAlert) {
          ctx.strokeStyle = '#ef4444';
          ctx.lineWidth = 2.5;
          ctx.beginPath(); ctx.arc(p.x, p.yl, 9, 0, Math.PI * 2); ctx.stroke();
        } else if (p.t.zFc <= -0.75 && p.t.zRpe <= 0) {
          ctx.strokeStyle = '#22c55e';
          ctx.lineWidth = 2.2;
          ctx.beginPath(); ctx.arc(p.x, p.yl, 8.5, 0, Math.PI * 2); ctx.stroke();
        }

        ctx.fillStyle = rightColor;
        ctx.beginPath(); ctx.arc(p.x, p.yr, 3.6, 0, Math.PI * 2); ctx.fill();

        ctx.fillStyle = THEME.bg;
        ctx.strokeStyle = leftColor;
        ctx.lineWidth = 2.4;
        ctx.beginPath(); ctx.arc(p.x, p.yl, 4.8, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
      }

      // Survol interactif
      if (this.hoverIdx >= 0 && this.pts[this.hoverIdx]) {
        const p = this.pts[this.hoverIdx];
        const t = p.t;
        ctx.save();
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath(); ctx.moveTo(p.x, pad.top); ctx.lineTo(p.x, pad.top + plotH); ctx.stroke();
        ctx.restore();

        const statusTxt = t.overreachingAlert
          ? 'ALERTE OVERREACHING (Paradoxe)'
          : (t.zFc <= -0.75 && t.zRpe <= 0 ? 'Signal d’adaptation aérobie' : 'Régime normal');
        const lines = [
          { color: THEME.hr, text: `FC_sub (palier 2 @ ${t.pSub} W) : ${t.hrSub} bpm` },
          { color: THEME.rpe, text: `RPE_sub : ${t.rpeSub} / 10` },
          { color: THEME.ef, text: `EF_LSCT : ${t.efLsct}` },
          { color: THEME.hrr, text: `HRR 60s : ${t.hrr60} bpm` },
          { color: THEME.hrv, text: `ln(rMSSD) 60s : ${t.lnRmssd60s ?? '—'}` },
          { text: `Statut : ${statusTxt} (zLSCT=${t.zLsct ?? 0})` }
        ];
        drawTooltip(ctx, W, H, p.x, p.yl, `Mini-LSCT du ${t.dateIso.slice(0, 10)}`, lines);
      }
    }
  }

  /* ==========================================================================
     CONTRÔLEUR UNIFIÉ DES 3 GRAPHIQUES (avec ResizeObserver)
     ========================================================================== */
  class HubChartsController {
    constructor({ pdCanvas, loadCanvas, lsctCanvas }) {
      this.pd = new PowerDurationChart(pdCanvas);
      this.load = new LoadDynamicsChart(loadCanvas);
      this.lsct = new LsctTrendChart(lsctCanvas);

      this.opts = { pdWindowDays: 60, loadMetric: 'sRpe', loadRangeDays: 60, lsctView: 'paradox' };
      this.cache = { mmpList: [], profile: null, dynamics: [], lsctTests: [] };

      if (typeof ResizeObserver !== 'undefined') {
        this._ro = new ResizeObserver(() => this.resizeAll());
        [pdCanvas, loadCanvas, lsctCanvas].forEach(c => c && this._ro.observe(c));
      } else {
        window.addEventListener('resize', () => this.resizeAll());
      }
    }

    updateAll({ mmpList, profile, dynamics, lsctTests }) {
      this.cache = { mmpList, profile, dynamics, lsctTests };
      this.renderAll();
    }

    setOptions(partial) {
      this.opts = { ...this.opts, ...partial };
      this.renderAll();
    }

    renderAll() {
      const c = this.cache;
      this.pd.setData(c.mmpList, c.profile, this.opts.pdWindowDays);
      this.load.setData(c.dynamics, this.opts.loadMetric, this.opts.loadRangeDays);
      this.lsct.setData(c.lsctTests, this.opts.lsctView);
    }

    resizeAll() {
      this.renderAll();
    }
  }

  return { PowerDurationChart, LoadDynamicsChart, LsctTrendChart, HubChartsController };
});
