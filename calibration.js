/**
 * ============================================================================
 * CALIBRATION.JS — Parcours de calibration complet (Départ à zéro)
 * ============================================================================
 * Protocole scientifique en 2 séances (Semaine 1) :
 *   - Mode Puissance/FTMS :
 *       1. Repères Aérobies (40 min) : Mini-LSCT 11 min + 25 min Z1 continue (ERG)
 *       2. Test CP/W' 3 + 12 min (50 min) : Échauffement & récup ERG / Efforts max SIM (+2.5%)
 *   - Mode Cardio seul :
 *       1. Repère Endurance Z1 (35 min) : allure parlée -> FC Z1 / LT1
 *       2. Test Progressif FC Max (28 min) : paliers + 3 min max -> FC max / FC CP
 * ============================================================================
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.CalibrationModule = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const DEFAULT_CAL_STATE = {
    status: 'PENDING', // 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'DISMISSED'
    step1Done: false,
    step1Date: null,
    step1Summary: null,
    step2Done: false,
    step2Date: null,
    step2Summary: null,
    lastCalibratedDate: null
  };

  let appRef = null;
  let modalEl = null;

  /* ==========================================================================
     1. STYLES & INFOBULLES AUTO-INJECTÉS (zéro modification requise dans CSS/help)
     ========================================================================== */
  function injectStylesOnce() {
    if (document.getElementById('calibration-styles')) return;
    const style = document.createElement('style');
    style.id = 'calibration-styles';
    style.textContent = `
      .cal-card {
        background: linear-gradient(135deg, rgba(15, 23, 42, 0.96), rgba(22, 34, 62, 0.96));
        border: 2px solid var(--accent);
        border-radius: var(--radius-md);
        padding: 18px 20px;
        box-shadow: var(--shadow-card);
      }
      .cal-card.recal { border-color: var(--orange); }
      .cal-header {
        display: flex;
        justify-content: space-between;
        align-items: flex-start;
        gap: 12px;
        flex-wrap: wrap;
        margin-bottom: 14px;
      }
      .cal-title {
        font-size: 1.02rem;
        font-weight: 900;
        color: var(--text);
        display: flex;
        align-items: center;
        gap: 8px;
      }
      .cal-sub {
        font-size: 0.83rem;
        color: var(--muted);
        margin-top: 3px;
        max-width: 720px;
      }
      .cal-steps-grid {
        display: grid;
        grid-template-columns: 1fr 1fr;
        gap: 12px;
      }
      @media (max-width: 760px) { .cal-steps-grid { grid-template-columns: 1fr; } }
      .cal-step-box {
        background: var(--bg);
        border: 1px solid var(--border);
        border-radius: 10px;
        padding: 14px 16px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        gap: 10px;
      }
      .cal-step-box.done {
        border-color: rgba(34, 197, 94, 0.55);
        background: rgba(34, 197, 94, 0.06);
      }
      .cal-step-top {
        display: flex;
        justify-content: space-between;
        align-items: center;
        gap: 8px;
      }
      .cal-step-name {
        font-weight: 800;
        font-size: 0.92rem;
        color: var(--text);
        display: inline-flex;
        align-items: center;
        gap: 6px;
      }
      .cal-step-desc {
        font-size: 0.8rem;
        color: var(--muted);
        line-height: 1.42;
      }
      .cal-step-meta {
        font-size: 0.76rem;
        color: var(--text-soft);
        background: var(--surface);
        border: 1px solid var(--border);
        border-radius: 6px;
        padding: 6px 9px;
      }
      .cal-diff-table {
        width: 100%;
        border-collapse: collapse;
        margin: 12px 0 16px;
        font-size: 0.86rem;
      }
      .cal-diff-table th, .cal-diff-table td {
        padding: 8px 10px;
        border-bottom: 1px solid var(--border);
      }
      .cal-diff-table .val-new {
        color: var(--green);
        font-weight: 900;
      }
      .cal-warn-box {
        background: rgba(245, 158, 11, 0.14);
        border: 1px solid var(--orange);
        color: #fde68a;
        border-radius: 8px;
        padding: 10px 12px;
        font-size: 0.83rem;
        margin-bottom: 14px;
        line-height: 1.45;
      }
      .cal-err-box {
        background: rgba(239, 68, 68, 0.14);
        border: 1px solid var(--red);
        color: #fecaca;
        border-radius: 8px;
        padding: 10px 12px;
        font-size: 0.83rem;
        margin-bottom: 14px;
        line-height: 1.45;
      }
    `;
    document.head.appendChild(style);
  }

  function registerHelpEntries() {
    if (!window.UiHelp || !window.UiHelp.HELP_DICTIONARY) return;
    Object.assign(window.UiHelp.HELP_DICTIONARY, {
      cal_journey: {
        title: 'Parcours de Calibration (Semaine 1)',
        subtitle: 'Départ à zéro scientifiquement calibré',
        plain: 'Deux séances complémentaires pour mesurer tes vrais seuils sans deviner : une séance douce de repères aérobies, puis un test guidé 3 min + 12 min.',
        interpret: 'Contrairement à un test FTP de 20 min unique, ce protocole sépare ta puissance aérobie stable (CP) de ta réserve anaérobie (W’) tout en calibrant tes seuils cardiaques.',
        action: 'À la fin de chaque étape, l’appli analyse automatiquement tes données et te propose d’appliquer tes nouveaux seuils en un clic.'
      },
      cal_step1: {
        title: 'Calibration 1 : Repères Aérobies (40 min)',
        subtitle: 'Mini-LSCT (11 min) + 25 min Endurance Z1',
        plain: 'Pose ta toute première référence sous-maximale (FC, HRR60 et battements RR) puis vérifie pendant 25 min que ta Zone 1 estimée reste vraiment facile.',
        interpret: 'Tu dois pouvoir parler par phrases complètes pendant le bloc de 25 min. Si ta FC grimpe trop haut, l’appli saura que ta CP estimée de départ est un peu optimiste.',
        action: 'Prépare ton corps en douceur et crée la ligne de base indispensable pour suivre tes futurs progrès au Mini-LSCT.'
      },
      cal_test_3_12: {
        title: 'Calibration 2 : Test CP / W’ (3 min + 12 min)',
        subtitle: 'Protocole validé (Karsten 2015 · Jones 2019)',
        plain: 'Deux efforts maximaux espacés de 15 min de récupération très douce : 3 min à bloc, puis 12 min à bloc. L’appli en déduit mathématiquement CP, W’, LT1 et FC max.',
        interpret: 'Gère bien ton allure : ne pars pas en sprint pur à la 1re seconde du 3 min, et vise un rythme régulier avec accélération finale sur les 3 dernières minutes du 12 min.',
        action: 'À réaliser reposé (48 h après la séance 1), ventilateur au maximum. L’appli bascule automatiquement en pente libre (+2,5 %) pendant les deux efforts max.'
      },
      cal_sim_mode: {
        title: 'Basculement automatique ERG ↔ Pente libre (SIM)',
        subtitle: 'Pilotage FTMS intelligent pendant le test',
        plain: 'L’échauffement et les 15 min de récup restent en mode ERG (confortable et précis). Pendant le 3 min et le 12 min max, le home trainer passe automatiquement en pente fixe (+2,5 %).',
        interpret: 'En mode SIM, ta puissance n’est jamais bridée : tu utilises tes propres vitesses de vélo pour pousser exactement ce que tes jambes peuvent donner.',
        action: 'Si tu manques de braquet ou moulines trop, utilise les boutons Pente -0,5 % / +0,5 % en bas du Cockpit pendant l’effort.'
      }
    });
  }

  function ensureCalState(profile) {
    return {
      ...DEFAULT_CAL_STATE,
      ...(profile && profile.calibration ? profile.calibration : {})
    };
  }

  function hasPowerEq(profile) {
    const eq = (profile && profile.equipment) || {};
    return Boolean(eq.trainerFtms || eq.powerMeter);
  }

  function needsCalibrationBanner(profile) {
    const cal = ensureCalState(profile);
    if (cal.status === 'DISMISSED') return { show: false, mode: 'NONE' };

    const powerMode = hasPowerEq(profile);
    const isEstimated = powerMode ? Boolean(profile.cpEstimated) : Boolean(profile.hrMaxEstimated);
    if (isEstimated || cal.status === 'IN_PROGRESS') {
      return { show: true, mode: 'INITIAL' };
    }
    if (cal.lastCalibratedDate) {
      const days = Math.floor((Date.now() - new Date(cal.lastCalibratedDate).getTime()) / 86400000);
      if (days >= 56) return { show: true, mode: 'RECALIBRATE', daysSince: days };
    }
    return { show: false, mode: 'NONE' };
  }

  /* ==========================================================================
     2. GÉNÉRATEURS DE SÉANCES DE CALIBRATION (ERG <-> SIM)
     ========================================================================== */
  function buildCalibrationWorkout(stepNum, profile) {
    const powerMode = hasPowerEq(profile);
    const cp = Math.max(90, Math.round(profile.cp || 200));
    const wp = Math.max(10000, Math.round(profile.wPrime || 18000));
    const lt1 = Math.max(70, Math.round(profile.lt1 || 0.78 * cp));

    if (!powerMode) {
      // PARCOURS CARDIO SEUL
      if (stepNum === 1) {
        return {
          archetype: 'CAL_HR_STEP1',
          targetDomain: 'Z1',
          ftmsMode: 'ERG',
          calibrationMeta: { type: 'CAL_HR_STEP1', stepNum: 1, hasPower: false },
          blocks: [
            {
              type: 'CALIBRATION_SEG', label: 'Mise en route douce', domain: 'Z1',
              duration_s: 300, targetWatts: Math.round(0.55 * cp), isRecovery: false,
              ftmsMode: 'ERG', cue: 'Mise en route tranquille 5 min — mets ta ceinture cardio bien en place.'
            },
            {
              type: 'CALIBRATION_SEG', label: 'Repère Endurance Z1 (allure parlée)', domain: 'Z1',
              duration_s: 1500, targetWatts: Math.round(0.82 * lt1), isRecovery: false,
              ftmsMode: 'ERG', calTag: 'HR_Z1_PROBE',
              cue: 'CALIBRATION 1 (25 min) : maintiens une allure régulière où tu peux parler en phrases complètes. L’appli mesure ta FC aérobie.'
            },
            { type: 'COOLDOWN', duration_s: 300, targetWatts: Math.round(0.50 * cp) }
          ],
          autoregulation: { ergCadenceFloorRpm: 55, maxPowerReductionPct: 0.15 }
        };
      }
      return {
        archetype: 'CAL_HR_STEP2',
        targetDomain: 'Z3',
        ftmsMode: 'ERG',
        calibrationMeta: { type: 'CAL_HR_STEP2', stepNum: 2, hasPower: false },
        blocks: [
          {
            type: 'CALIBRATION_SEG', label: 'Échauffement progressif', domain: 'Z1',
            duration_s: 600, targetWatts: Math.round(0.60 * cp), isRecovery: false,
            ftmsMode: 'ERG', cue: 'Échauffement 10 min en augmentant très progressivement le rythme.'
          },
          {
            type: 'CALIBRATION_SEG', label: 'Palier 1 — Tempo modéré', domain: 'Z2',
            duration_s: 180, targetWatts: Math.round(0.85 * cp), isRecovery: false,
            ftmsMode: 'ERG', cue: 'Palier 1/3 (3 min) : effort soutenu mais confortable (RPE 5–6/10).'
          },
          {
            type: 'CALIBRATION_SEG', label: 'Palier 2 — Seuil élevé', domain: 'Z2',
            duration_s: 180, targetWatts: Math.round(0.98 * cp), isRecovery: false,
            ftmsMode: 'ERG', cue: 'Palier 2/3 (3 min) : respiration appuyée, effort dur (RPE 7–8/10).'
          },
          {
            type: 'CALIBRATION_SEG', label: 'Palier 3 — Très soutenu', domain: 'Z3',
            duration_s: 180, targetWatts: Math.round(1.08 * cp), isRecovery: false,
            ftmsMode: 'ERG', cue: 'Palier 3/3 (3 min) : monte encore d’un cran avant le final maximal.'
          },
          {
            type: 'CALIBRATION_SEG', label: 'EFFORT MAX 3 MIN (Capture FC Max)', domain: 'Z3',
            duration_s: 180, targetWatts: Math.round(1.22 * cp), isRecovery: false,
            ftmsMode: 'ERG', calTag: 'HR_MAX_EFFORT',
            cue: 'FINAL 3 MIN À BLOC : pousse au maximum sur les 90 dernières secondes pour capturer ta vraie FC max !'
          },
          { type: 'COOLDOWN', duration_s: 360, targetWatts: Math.round(0.48 * cp) }
        ],
        autoregulation: { ergCadenceFloorRpm: 55, maxPowerReductionPct: 0.15 }
      };
    }

    // PARCOURS PUISSANCE / HOME TRAINER (FTMS)
    if (stepNum === 1) {
      return {
        archetype: 'CAL_STEP1_AEROBIC',
        targetDomain: 'Z1',
        ftmsMode: 'ERG',
        calibrationMeta: { type: 'CAL_STEP1_AEROBIC', stepNum: 1, hasPower: true },
        blocks: [
          {
            type: 'MINI_LSCT_WARMUP', duration_s: 660,
            stages: [
              { duration_s: 300, targetWatts: Math.round(0.55 * cp) },
              { duration_s: 300, targetWatts: Math.round(0.75 * cp) },
              { duration_s: 60, targetWatts: 0, captureHrr60: true }
            ]
          },
          {
            type: 'CALIBRATION_SEG', label: 'Calibration Z1 · Endurance continue', domain: 'Z1',
            duration_s: 1500, targetWatts: Math.round(0.82 * lt1), isRecovery: false,
            ftmsMode: 'ERG', calTag: 'Z1_PROBE',
            cue: 'CALIBRATION 1 (25 min ERG) : vérifie que tu peux parler aisément. L’appli enregistre ta FC stabilisée et ta dérive en Z1.'
          },
          { type: 'COOLDOWN', duration_s: 240, targetWatts: Math.round(0.50 * cp) }
        ],
        autoregulation: { ergCadenceFloorRpm: 60, maxPowerReductionPct: 0.15 }
      };
    }

    // ÉTAPE 2 : TEST CP / W' 3 MIN + 12 MIN (Bascule auto ERG <-> SIM +2,5 %)
    const ref3m = Math.round(cp + wp / 180);
    const ref12m = Math.round(cp + wp / 720);

    return {
      archetype: 'CAL_STEP2_CP_3_12',
      targetDomain: 'Z3',
      ftmsMode: 'ERG',
      calibrationMeta: { type: 'CAL_STEP2_CP_3_12', stepNum: 2, hasPower: true },
      blocks: [
        {
          type: 'CALIBRATION_SEG', label: 'Échauffement 1/3 (ERG facile)', domain: 'Z1',
          duration_s: 300, targetWatts: Math.round(0.52 * cp), isRecovery: false,
          ftmsMode: 'ERG', cue: 'Échauffement progressif (ERG). Mets ton ventilateur au maximum et prépare ton bidon.'
        },
        {
          type: 'CALIBRATION_SEG', label: 'Échauffement 2/3 (ERG modéré)', domain: 'Z1',
          duration_s: 180, targetWatts: Math.round(0.68 * cp), isRecovery: false,
          ftmsMode: 'ERG', cue: 'Montée en température douce — cadence souple 85–95 RPM.'
        },
        {
          type: 'CALIBRATION_SEG', label: 'Échauffement 3/3 (ERG tempo)', domain: 'Z2',
          duration_s: 120, targetWatts: Math.round(0.80 * cp), isRecovery: false,
          ftmsMode: 'ERG', cue: 'Mise en régime cardiovasculaire avant deux petits réveils courts.'
        },
        {
          type: 'CALIBRATION_SEG', label: 'Réveil neuromusculaire 1/2', domain: 'Z3',
          duration_s: 15, targetWatts: Math.round(1.10 * cp), isRecovery: false,
          ftmsMode: 'ERG', cue: 'Accélération courte 15 s à bonne cadence (95+ RPM).'
        },
        {
          type: 'CALIBRATION_SEG', label: 'Récupération réveil', domain: 'Z1',
          duration_s: 45, targetWatts: Math.round(0.50 * cp), isRecovery: true, ftmsMode: 'ERG'
        },
        {
          type: 'CALIBRATION_SEG', label: 'Réveil neuromusculaire 2/2', domain: 'Z3',
          duration_s: 15, targetWatts: Math.round(1.10 * cp), isRecovery: false,
          ftmsMode: 'ERG', cue: 'Deuxième réveil 15 s.'
        },
        {
          type: 'CALIBRATION_SEG', label: 'Préparation 3 min (bascule SIM imminente)', domain: 'Z1',
          duration_s: 165, targetWatts: Math.round(0.50 * cp), isRecovery: true,
          ftmsMode: 'ERG', cue: 'Bientôt le 3 MIN ALL-OUT : place un braquet moyen-grand, le home trainer passera seul en pente libre (+2,5 %).'
        },
        {
          type: 'CALIBRATION_SEG', label: 'TEST MAX 1 · 3 MIN ALL-OUT (SIM +2,5%)', domain: 'Z3',
          duration_s: 180, targetWatts: ref3m, isRecovery: false,
          ftmsMode: 'SIM', simGradePct: 2.5, calTag: 'MAX_3MIN',
          cue: 'MODE PENTE LIBRE (+2,5 %) · 3 MIN ALL-OUT : règle l’allure aux vitesses ! Départ fort mais contrôlé, tout donner sur la dernière minute !'
        },
        {
          type: 'CALIBRATION_SEG', label: 'Récupération active complète (ERG doux)', domain: 'Z1',
          duration_s: 900, targetWatts: Math.round(0.45 * cp), isRecovery: true,
          ftmsMode: 'ERG', calTag: 'CAL_REST',
          cue: 'RETOUR ERG DOUX (15 min) : bois, respire et tourne les jambes sans forcer pour recharger >95% de W’ avant le 12 min.'
        },
        {
          type: 'CALIBRATION_SEG', label: 'TEST MAX 2 · 12 MIN ALL-OUT (SIM +2,5%)', domain: 'Z3',
          duration_s: 720, targetWatts: ref12m, isRecovery: false,
          ftmsMode: 'SIM', simGradePct: 2.5, calTag: 'MAX_12MIN',
          cue: 'MODE PENTE LIBRE (+2,5 %) · 12 MIN ALL-OUT : départ régulier sans te griller, tiens le cap de 4 à 9 min et vide tout sur les 3 dernières minutes !'
        },
        {
          type: 'COOLDOWN', duration_s: 360, targetWatts: Math.round(0.48 * cp)
        }
      ],
      autoregulation: { ergCadenceFloorRpm: 60, maxPowerReductionPct: 0.15 }
    };
  }

  /* ==========================================================================
     3. AFFICHAGE DE LA CARTE PARCOURS DANS L'ONGLET AUJOURD'HUI
     ========================================================================== */
  function renderJourneyCard(containerId, profile) {
    const slot = document.getElementById(containerId);
    if (!slot) return;

    const check = needsCalibrationBanner(profile);
    if (!check.show) {
      slot.innerHTML = '';
      return;
    }

    const cal = ensureCalState(profile);
    const powerMode = hasPowerEq(profile);
    const isRecal = check.mode === 'RECALIBRATE';

    const titleText = isRecal
      ? `Recalibration conseillée (dernière mesure il y a ${check.daysSince} jours)`
      : (powerMode ? 'Parcours de Calibration — Départ à zéro (2 séances)' : 'Parcours de Calibration Cardio (2 séances)');

    const subtitleText = isRecal
      ? 'Tes seuils ont pu évoluer depuis 8 semaines. Relance le test 3 + 12 min pour garder tes zones parfaitement justes.'
      : (powerMode
        ? 'Tes zones actuelles sont estimées. Réalise ces 2 séances en Semaine 1 (espacées de 48 h) pour calibrer automatiquement CP, W’, LT1, FC max et ton suivi Mini-LSCT.'
        : 'Ta FC max est actuellement estimée (formule de Tanaka). Ces 2 sorties calibreront tes vraies zones cardiaques.');

    const s1Title = powerMode ? 'Étape 1 · Repères Aérobies (40 min)' : 'Étape 1 · Endurance Allure Parlée (35 min)';
    const s1Desc = powerMode
      ? 'Mini-LSCT (11 min, HRR60 + RR) puis 25 min en Zone 1 facile (mode ERG). Pose ta ligne de base sans fatigue.'
      : '25 min à allure conversationnelle régulière avec ta ceinture cardio pour mesurer ta FC aérobie de base.';

    const s2Title = powerMode ? 'Étape 2 · Test CP/W’ 3 + 12 min (50 min)' : 'Étape 2 · Test Progressif FC Max (28 min)';
    const s2Desc = powerMode
      ? 'Échauffement & 15 min récup en ERG + deux efforts max (3 min et 12 min) en <strong>pente libre automatique (+2,5 %)</strong>.'
      : 'Échauffement + 3 paliers croissants + 3 min à bloc pour capturer ta vraie FC max et tes seuils Z1/Z2/Z3.';

    const s1Meta = cal.step1Done && cal.step1Summary
      ? `Validée le ${cal.step1Date} · ${cal.step1Summary.hrZ1Mean ? `FC Z1 moy. ${cal.step1Summary.hrZ1Mean} bpm` : 'Base enregistrée'}`
      : 'À faire en premier (idéal dès réception de ta ceinture cardio)';

    const s2Meta = cal.step2Done && cal.step2Summary
      ? `Validée le ${cal.step2Date} · ${cal.step2Summary.cp ? `CP ${cal.step2Summary.cp} W · W’ ${(cal.step2Summary.wPrime / 1000).toFixed(1)} kJ` : `FC max ${cal.step2Summary.hrMaxObs} bpm`}`
      : (cal.step1Done ? 'Prête ! À lancer après 48 h de récupération (reposé)' : 'Recommandée 48 h après l’étape 1');

    slot.innerHTML = `
      <div class="cal-card ${isRecal ? 'recal' : ''}">
        <div class="cal-header">
          <div>
            <div class="cal-title">
              <span>${titleText}</span>
              <button type="button" class="help-trigger" data-help="cal_journey" aria-label="Aide calibration">?</button>
            </div>
            <div class="cal-sub">${subtitleText}</div>
          </div>
          <button type="button" id="btn-cal-dismiss" class="btn btn-ghost btn-sm" title="Masquer ce bandeau (relançable dans Profil)">Masquer</button>
        </div>

        <div class="cal-steps-grid">
          <div class="cal-step-box ${cal.step1Done ? 'done' : ''}">
            <div>
              <div class="cal-step-top">
                <span class="cal-step-name">
                  ${s1Title}
                  <button type="button" class="help-trigger" data-help="cal_step1" aria-label="Aide étape 1">?</button>
                </span>
                <span class="badge-soft ${cal.step1Done ? 'verified' : 'estimated'}">${cal.step1Done ? 'Fait ✓' : 'Étape 1'}</span>
              </div>
              <div class="cal-step-desc" style="margin-top:6px;">${s1Desc}</div>
            </div>
            <div class="cal-step-meta">${s1Meta}</div>
            <button type="button" id="btn-cal-launch-1" class="btn ${cal.step1Done ? 'btn-ghost' : 'btn-primary'} btn-sm">
              ${cal.step1Done ? 'Refaire l’étape 1' : 'Lancer la Calibration 1'}
            </button>
          </div>

          <div class="cal-step-box ${cal.step2Done ? 'done' : ''}">
            <div>
              <div class="cal-step-top">
                <span class="cal-step-name">
                  ${s2Title}
                  <button type="button" class="help-trigger" data-help="${powerMode ? 'cal_test_3_12' : 'cal_journey'}" aria-label="Aide étape 2">?</button>
                </span>
                <span class="badge-soft ${cal.step2Done ? 'verified' : 'estimated'}">${cal.step2Done ? 'Fait ✓' : 'Étape 2'}</span>
              </div>
              <div class="cal-step-desc" style="margin-top:6px;">${s2Desc}</div>
            </div>
            <div class="cal-step-meta">${s2Meta}</div>
            <button type="button" id="btn-cal-launch-2" class="btn ${cal.step1Done && !cal.step2Done ? 'btn-success' : 'btn-primary'} btn-sm">
              ${cal.step2Done ? 'Refaire le test' : (powerMode ? 'Lancer le Test CP/W’ (3 + 12 min)' : 'Lancer le Test FC Max')}
            </button>
          </div>
        </div>
      </div>
    `;

    document.getElementById('btn-cal-launch-1').addEventListener('click', () => startCalibrationStep(1));
    document.getElementById('btn-cal-launch-2').addEventListener('click', () => startCalibrationStep(2));
    document.getElementById('btn-cal-dismiss').addEventListener('click', async () => {
      if (!appRef) return;
      appRef.profile.calibration = { ...ensureCalState(appRef.profile), status: 'DISMISSED' };
      await appRef.hub.saveProfile(appRef.profile);
      slot.innerHTML = '';
    });
  }

  function startCalibrationStep(stepNum) {
    if (!appRef) return;
    const workout = buildCalibrationWorkout(stepNum, appRef.profile);
    const adapted = {
      preSessionDecision: { rd: appRef.currentDecision?.rd || 70, status: 'GREEN', adjusted: false },
      notes: ['Séance issue du Parcours de Calibration officiel.'],
      workout
    };
    appRef.loadWorkoutIntoLive(adapted);
  }

  /* ==========================================================================
     4. ANALYSE AUTOMATIQUE POST-TEST & MODALE DE VALIDATION AVANT / APRÈS
     ========================================================================== */
  function maxRollingMean(arr, win = 5, minValid = 40) {
    let best = 0;
    for (let i = 0; i <= arr.length - win; i++) {
      let sum = 0, cnt = 0;
      for (let k = 0; k < win; k++) {
        if (arr[i + k] > minValid) { sum += arr[i + k]; cnt++; }
      }
      if (cnt === win) {
        const avg = sum / win;
        if (avg > best) best = avg;
      }
    }
    return Math.round(best);
  }

  function meanPositive(arr, minVal = 1) {
    let s = 0, c = 0;
    for (let i = 0; i < arr.length; i++) {
      if (arr[i] >= minVal) { s += arr[i]; c++; }
    }
    return c > 0 ? s / c : 0;
  }

  function extractSlice(typedArr, marker) {
    if (!marker || !typedArr) return [];
    const s = Math.max(0, marker.startIdx);
    const e = Math.min(typedArr.length, marker.endIdx);
    return e > s ? Array.from(typedArr.slice(s, e)) : [];
  }

  async function onCalibrationSessionSaved(meta, streams, calMeta, calMarkers) {
    if (!appRef || !calMeta) return;
    const CE = window.CyclingEngine;
    const OB = window.OnboardingModule;
    const profile = appRef.profile;
    const cal = ensureCalState(profile);
    const today = meta.dateDay || new Date().toISOString().slice(0, 10);

    // ---- CAS A : ÉTAPE 1 (PUISSANCE OU CARDIO SEUL) ----
    if (calMeta.stepNum === 1) {
      const tag = calMeta.hasPower ? 'Z1_PROBE' : 'HR_Z1_PROBE';
      const hrProbe = extractSlice(streams.hr, calMarkers[tag]);
      const wProbe = extractSlice(streams.watts, calMarkers[tag]);
      // Ignore les 5 premières minutes de stabilisation si bloc >= 10 min
      const offset = hrProbe.length >= 600 ? 300 : 0;
      const stableHr = hrProbe.slice(offset);
      const hrZ1Mean = Math.round(meanPositive(stableHr, 40));
      const wZ1Mean = Math.round(meanPositive(wProbe.slice(offset), 1));

      let driftPct = null;
      if (stableHr.length >= 300) {
        const mid = Math.floor(stableHr.length / 2);
        const h1 = meanPositive(stableHr.slice(0, mid), 40);
        const h2 = meanPositive(stableHr.slice(mid), 40);
        if (h1 > 40 && h2 > 40) driftPct = Math.round(((h2 - h1) / h1) * 1000) / 10;
      }

      cal.step1Done = true;
      cal.step1Date = today;
      cal.status = cal.step2Done ? 'COMPLETED' : 'IN_PROGRESS';
      cal.step1Summary = { hrZ1Mean: hrZ1Mean || null, wZ1Mean: wZ1Mean || null, driftPct };
      profile.calibration = cal;

      // En mode cardio seul, on peut déjà affiner hrLt1 (+10 bpm au-dessus de l'endurance facile)
      let proposedHrLt1 = null;
      if (hrZ1Mean > 90) {
        proposedHrLt1 = Math.min(profile.hrCp - 10, Math.max(profile.hrRest + 45, hrZ1Mean + 8));
      }

      let note = '';
      if (hrZ1Mean === 0) {
        note = 'Aucune donnée cardio détectée sur le bloc Z1 (connecte ta ceinture dès qu’elle arrive pour la mesure FC et HRR60).';
      } else if (hrZ1Mean > (profile.hrLt1 || 148) + 6) {
        note = `Ta FC moyenne en Z1 (${hrZ1Mean} bpm) est un peu élevée par rapport à ton plafond LT1 estimé (${profile.hrLt1} bpm). Ta CP de départ était probablement légèrement surestimée — le Test 2 (3+12 min) va remettre ça d’équerre.`;
      } else {
        note = `Excellente base aérobie : FC moyenne stabilisée à ${hrZ1Mean} bpm${driftPct !== null ? ` (dérive ${driftPct >= 0 ? '+' : ''}${driftPct}%)` : ''}. Tu es prêt pour l’étape 2 dans 48 heures !`;
      }

      await appRef.hub.saveProfile(profile);
      await appRef.refreshPrepAndHub();

      showCalibrationModal({
        title: 'Calibration 1 enregistrée !',
        subtitle: calMeta.hasPower ? 'Repères Aérobies & Mini-LSCT complétés.' : 'Repère Endurance Cardio complété.',
        bodyHtml: `
          <div class="note-item" style="border-color:var(--green);margin-bottom:14px;">${note}</div>
          <table class="cal-diff-table">
            <thead><tr><th>Indicateur mesuré</th><th>Valeur observée</th></tr></thead>
            <tbody>
              ${calMeta.hasPower && wZ1Mean ? `<tr><td>Puissance moyenne Z1</td><td><strong>${wZ1Mean} W</strong></td></tr>` : ''}
              <tr><td>FC moyenne stabilisée Z1</td><td><strong>${hrZ1Mean ? hrZ1Mean + ' bpm' : 'Non mesurée'}</strong></td></tr>
              <tr><td>Dérive cardiaque sur le bloc</td><td><strong>${driftPct !== null ? driftPct + ' %' : '—'}</strong></td></tr>
              ${proposedHrLt1 ? `<tr><td>Plafond FC Zone 1 (LT1) suggéré</td><td class="val-new">${proposedHrLt1} bpm (actuel : ${profile.hrLt1} bpm)</td></tr>` : ''}
            </tbody>
          </table>
        `,
        canApply: Boolean(proposedHrLt1 && !calMeta.hasPower),
        applyLabel: 'Mettre à jour ma FC LT1',
        onApply: async () => {
          profile.hrLt1 = proposedHrLt1;
          await appRef.hub.saveProfile(profile);
          appRef._renderProfileForm();
          await appRef.refreshPrepAndHub();
        }
      });
      return;
    }

    // ---- CAS B : ÉTAPE 2 PUISSANCE — TEST CP/W' 3 MIN + 12 MIN ----
    if (calMeta.type === 'CAL_STEP2_CP_3_12') {
      const w3 = extractSlice(streams.watts, calMarkers.MAX_3MIN);
      const w12 = extractSlice(streams.watts, calMarkers.MAX_12MIN);
      const hr12 = extractSlice(streams.hr, calMarkers.MAX_12MIN);

      const t3 = w3.length;
      const t12 = w12.length;
      const p3 = Math.round(meanPositive(w3, 0) * 10) / 10;
      const p12 = Math.round(meanPositive(w12, 0) * 10) / 10;

      const hrMaxObs = maxRollingMean(streams.hr, 5, 40);
      const hr12Tail = hr12.slice(Math.max(0, hr12.length - 240));
      const hrCpObs = Math.round(meanPositive(hr12Tail, 40));

      const warnings = [];
      if (t3 < 150) warnings.push(`Effort 3 min incomplet (${t3} s enregistrées au lieu de 180 s).`);
      if (t12 < 600) warnings.push(`Effort 12 min incomplet (${t12} s enregistrées au lieu de 720 s).`);

      // Régression Travail-Temps sur les durées réellement effectuées (minimum 180s et 600s pour fiabilité)
      const fit = (t3 >= 150 && t12 >= 570 && p3 > 50 && p12 > 50)
        ? CE.CapacityModel.fitCriticalPower([{ t: Math.max(180, t3), p: p3 }, { t: Math.max(600, t12), p: p12 }])
        : { accepted: false, reason: 'Un des deux efforts maximaux (3 min ou 12 min) est manquant ou trop court pour calculer CP et W’.' };

      if (!fit.accepted) {
        let coaching = fit.reason;
        if (fit.wPrime !== undefined && fit.wPrime < 5000) {
          coaching += ' — Indice : ton 3 min était probablement trop prudent par rapport au 12 min (écart de puissance trop faible).';
        } else if (fit.wPrime !== undefined && fit.wPrime > 35000) {
          coaching += ' — Indice : tu t’es probablement grillé trop vite dans le 12 min, ou tu n’avais pas assez récupéré après le 3 min.';
        }

        showCalibrationModal({
          title: 'Test CP / W’ non validé par les garde-fous',
          subtitle: `3 min : ${p3} W (${t3} s) · 12 min : ${p12} W (${t12} s)`,
          bodyHtml: `
            <div class="cal-err-box"><strong>Analyse :</strong> ${coaching}</div>
            <p style="font-size:0.84rem;color:var(--text-soft);line-height:1.5;">
              Ta séance a bien été sauvegardée dans ton historique, mais ton profil n’a pas été modifié pour éviter des zones fausses.
              Tu pourras retenter le test reposé dans 3 à 4 jours (ou ajuster tes valeurs dans l’onglet Profil).
            </p>
          `,
          canApply: false
        });
        return;
      }

      const newCp = Math.round(fit.cp);
      const newWprime = fit.wPrime;
      const newLt1 = Math.round(0.78 * newCp);

      // Proposition intelligente des seuils cardiaques si ceinture présente
      const updateHrMax = hrMaxObs >= 150 && (profile.hrMaxEstimated || hrMaxObs > profile.hrMax);
      const newHrMax = updateHrMax ? hrMaxObs : profile.hrMax;
      const derived = OB.deriveHrThresholds(profile.hrRest, newHrMax);
      const newHrCp = (hrCpObs >= 120 && hrCpObs <= newHrMax - 3) ? hrCpObs : derived.hrCp;
      const newHrLt1 = (cal.step1Summary?.hrZ1Mean && cal.step1Summary.hrZ1Mean < newHrCp - 12)
        ? Math.min(newHrCp - 12, cal.step1Summary.hrZ1Mean + 8)
        : Math.min(newHrCp - 12, derived.hrLt1);

      const mass = profile.massKg || 70;
      const warnHtml = warnings.length
        ? `<div class="cal-warn-box"><strong>Attention :</strong> ${warnings.join(' ')} Vérifie la cohérence avant d’appliquer.</div>`
        : '';

      showCalibrationModal({
        title: 'Calibration CP / W’ réussie !',
        subtitle: `Efforts mesurés : 3 min à ${p3} W · 12 min à ${p12} W`,
        bodyHtml: `
          ${warnHtml}
          <table class="cal-diff-table">
            <thead><tr><th>Paramètre</th><th>Actuel</th><th>Nouveau calibré</th></tr></thead>
            <tbody>
              <tr><td>Puissance Critique (CP)</td><td>${profile.cp} W</td><td class="val-new">${newCp} W (${(newCp / mass).toFixed(2)} W/kg)</td></tr>
              <tr><td>Réserve anaérobie (W’)</td><td>${(profile.wPrime / 1000).toFixed(1)} kJ</td><td class="val-new">${(newWprime / 1000).toFixed(1)} kJ (${newWprime} J)</td></tr>
              <tr><td>Premier seuil (LT1 — plafond Z1)</td><td>${profile.lt1} W</td><td class="val-new">${newLt1} W</td></tr>
              ${hrMaxObs >= 150 ? `<tr><td>FC Max</td><td>${profile.hrMax} bpm ${profile.hrMaxEstimated ? '(est.)' : ''}</td><td class="val-new">${newHrMax} bpm</td></tr>` : ''}
              ${hrCpObs >= 120 ? `<tr><td>FC au seuil CP (plafond Z2)</td><td>${profile.hrCp} bpm</td><td class="val-new">${newHrCp} bpm</td></tr>` : ''}
              ${hrMaxObs >= 150 ? `<tr><td>FC à LT1 (plafond Z1)</td><td>${profile.hrLt1} bpm</td><td class="val-new">${newHrLt1} bpm</td></tr>` : ''}
            </tbody>
          </table>
          <div class="note-item" style="border-color:var(--green);">
            Tes 3 zones d’entraînement, ton solveur 30/30 et ta jauge W’bal vont être recalibrés instantanément sur ces mesures réelles.
          </div>
        `,
        canApply: true,
        applyLabel: 'Appliquer cette calibration à mon profil',
        onApply: async () => {
          profile.cp = newCp;
          profile.wPrime = newWprime;
          profile.lt1 = newLt1;
          profile.cpEstimated = false;
          profile.cpSource = 'CAL_3_12';
          if (hrMaxObs >= 150) {
            profile.hrMax = newHrMax;
            profile.hrMaxEstimated = false;
            profile.hrCp = newHrCp;
            profile.hrLt1 = newHrLt1;
          }
          profile.cpHistory = [...(profile.cpHistory || []), { date: today, cp: newCp, wPrime: newWprime, source: 'CAL_3_12' }];
          profile.calibration = {
            ...cal,
            status: 'COMPLETED',
            step2Done: true,
            step2Date: today,
            lastCalibratedDate: today,
            step2Summary: { p3min: p3, p12min: p12, cp: newCp, wPrime: newWprime, lt1: newLt1, hrMaxObs, hrCpObs }
          };
          await appRef.hub.saveProfile(profile);
          OB.applyProfileToDom(profile);
          appRef._renderProfileForm();
          await appRef.refreshPrepAndHub();
        }
      });
      return;
    }

    // ---- CAS C : ÉTAPE 2 CARDIO SEUL — TEST FC MAX ----
    if (calMeta.type === 'CAL_HR_STEP2') {
      const hrMaxObs = maxRollingMean(streams.hr, 5, 40);
      if (hrMaxObs < 140) {
        showCalibrationModal({
          title: 'Capture FC Max insuffisante',
          subtitle: `Pic observé : ${hrMaxObs || '—'} bpm`,
          bodyHtml: '<div class="cal-err-box">La ceinture cardio n’a pas transmis un pic suffisant (≥ 140 bpm) pour calibrer ta FC max. Vérifie la connexion Bluetooth cardio avant de retenter.</div>',
          canApply: false
        });
        return;
      }
      const newHrMax = Math.max(hrMaxObs, profile.hrMaxEstimated ? hrMaxObs : profile.hrMax);
      const derived = OB.deriveHrThresholds(profile.hrRest, newHrMax);
      const newHrLt1 = (cal.step1Summary?.hrZ1Mean && cal.step1Summary.hrZ1Mean < derived.hrCp - 12)
        ? Math.min(derived.hrCp - 12, cal.step1Summary.hrZ1Mean + 8)
        : derived.hrLt1;

      showCalibrationModal({
        title: 'Calibration Cardio réussie !',
        subtitle: `Pic cardiaque soutenu (5 s) mesuré : ${hrMaxObs} bpm`,
        bodyHtml: `
          <table class="cal-diff-table">
            <thead><tr><th>Seuil cardiaque</th><th>Actuel</th><th>Nouveau calibré</th></tr></thead>
            <tbody>
              <tr><td>FC Max</td><td>${profile.hrMax} bpm</td><td class="val-new">${newHrMax} bpm</td></tr>
              <tr><td>FC LT1 (plafond Z1)</td><td>${profile.hrLt1} bpm</td><td class="val-new">${newHrLt1} bpm</td></tr>
              <tr><td>FC Seuil CP (plafond Z2)</td><td>${profile.hrCp} bpm</td><td class="val-new">${derived.hrCp} bpm</td></tr>
            </tbody>
          </table>
        `,
        canApply: true,
        applyLabel: 'Appliquer mes zones cardiaques',
        onApply: async () => {
          profile.hrMax = newHrMax;
          profile.hrMaxEstimated = false;
          profile.hrLt1 = newHrLt1;
          profile.hrCp = derived.hrCp;
          profile.calibration = {
            ...cal,
            status: 'COMPLETED',
            step2Done: true,
            step2Date: today,
            lastCalibratedDate: today,
            step2Summary: { hrMaxObs: newHrMax }
          };
          await appRef.hub.saveProfile(profile);
          appRef._renderProfileForm();
          await appRef.refreshPrepAndHub();
        }
      });
    }
  }

  function showCalibrationModal({ title, subtitle, bodyHtml, canApply = false, applyLabel = 'Appliquer', onApply = null }) {
    if (!modalEl) {
      modalEl = document.createElement('div');
      modalEl.id = 'calibration-result-modal';
      modalEl.className = 'modal-overlay';
      modalEl.setAttribute('role', 'dialog');
      modalEl.setAttribute('aria-modal', 'true');
      document.body.appendChild(modalEl);
    }

    modalEl.innerHTML = `
      <div class="modal-box">
        <div class="card-title" style="font-size:1rem;margin-bottom:4px;">${title}</div>
        <div style="font-size:0.84rem;color:var(--muted);margin-bottom:14px;">${subtitle}</div>
        <div>${bodyHtml}</div>
        <div style="display:flex;gap:10px;margin-top:16px;flex-wrap:wrap;">
          ${canApply ? `<button type="button" id="btn-cal-modal-apply" class="btn btn-success" style="flex:1">${applyLabel}</button>` : ''}
          <button type="button" id="btn-cal-modal-close" class="btn btn-ghost" style="${canApply ? '' : 'flex:1'}">Fermer</button>
        </div>
      </div>
    `;

    modalEl.classList.add('open');
    document.getElementById('btn-cal-modal-close').addEventListener('click', () => modalEl.classList.remove('open'));
    if (canApply && onApply) {
      document.getElementById('btn-cal-modal-apply').addEventListener('click', async () => {
        await onApply();
        modalEl.classList.remove('open');
      });
    }
  }

  async function resetAndOpenJourney() {
    if (!appRef) return;
    appRef.profile.calibration = { ...ensureCalState(appRef.profile), status: 'IN_PROGRESS' };
    await appRef.hub.saveProfile(appRef.profile);
    await appRef.refreshPrepAndHub();
    appRef._switchTab('prep');
    document.getElementById('calibration-journey-slot')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function init(appInstance) {
    appRef = appInstance;
    injectStylesOnce();
    registerHelpEntries();
  }

  return {
    init,
    renderJourneyCard,
    buildCalibrationWorkout,
    startCalibrationStep,
    onCalibrationSessionSaved,
    resetAndOpenJourney
  };
});
