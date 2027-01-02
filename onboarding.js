/**
 * ============================================================================
 * ONBOARDING.JS — Assistant 5 étapes, Profil étendu & Adaptation UI/Matériel
 * ============================================================================
 * Étapes :
 *   1. Identité & biométrie (Prénom, âge, sexe, poids, taille, FC repos/max)
 *   2. Pratique & disponibilités (discipline, séances/sem, heures/sem, autres sports)
 *   3. Matériel à disposition (FTMS, capteur puissance, cardio BLE, GPS .FIT)
 *   4. Niveau & données existantes (Import .FIT, FTP/CP connue, ou estimation auto)
 *   5. Récapitulatif personnalisé (zones Z1/Z2/Z3, modèle TID, mode Essentiel/Expert)
 * ============================================================================
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.OnboardingModule = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ==========================================================================
     1. PROFIL ÉTENDU PAR DÉFAUT & UTILITAIRES PHYSIOLOGIQUES
     ========================================================================== */
  const DEFAULT_EXTENDED_PROFILE = {
    id: 'current',
    onboardingDone: false,
    uiMode: 'essential', // 'essential' | 'expert'

    // Étape 1 : Identité & biométrie
    firstName: '',
    age: 30,
    sex: 'M',
    massKg: 70,
    heightCm: 175,
    hrRest: 52,
    hrMax: 187,
    hrMaxEstimated: true,
    hrLt1: 149,
    hrCp: 171,

    // Étape 2 : Pratique & disponibilités
    discipline: 'road', // 'road' | 'mtb' | 'indoor' | 'triathlon' | 'fitness'
    sessionsPerWeek: 4,
    weeklyHours: 6,
    otherSports: [], // ['strength', 'running', 'swimming', 'other']

    // Étape 3 : Matériel à disposition
    equipment: {
      trainerFtms: true,
      powerMeter: false,
      hrMonitor: true,
      gpsFit: false
    },

    // Étape 4 : Données & capacités
    dataSourceMode: 'unknown', // 'fit' | 'known' | 'unknown'
    level: 'intermediate',     // 'beginner' | 'intermediate' | 'trained' | 'competitive'
    cp: 210,
    wPrime: 18000,
    lt1: 164,
    kappa: 1.0,
    cpEstimated: true,
    cpSource: 'ESTIMATED',
    cpHistory: []
  };

  const DISCIPLINES = [
    { id: 'road', title: 'Route & Cyclosport', sub: 'Sorties longues, bosses, tempo et seuil.' },
    { id: 'mtb', title: 'VTT / Gravel', sub: 'Relances répétées, force et endurance tout-terrain.' },
    { id: 'indoor', title: 'Home Trainer', sub: 'Séances structurées en intérieur et suivi précis.' },
    { id: 'triathlon', title: 'Triathlon / Multi-sports', sub: 'Gestion fine de la fatigue combinée.' },
    { id: 'fitness', title: 'Forme & Santé', sub: 'Reprise progressive, cardio et plaisir sans surcharge.' }
  ];

  const OTHER_SPORTS = [
    { id: 'strength', title: 'Renforcement / Muscu', sub: 'Calisthénie, salle ou préparation physique.' },
    { id: 'running', title: 'Course à pied / Trail', sub: 'Impact musculaire et charge cardio additionnelle.' },
    { id: 'swimming', title: 'Natation', sub: 'Volume aérobie porté, faible impact articulaire.' },
    { id: 'other', title: 'Autre sport', sub: 'Sports collectifs, escalade, rando, raquette...' }
  ];

  const EQUIPMENT_ITEMS = [
    {
      key: 'trainerFtms',
      title: 'Home Trainer connecté (FTMS)',
      sub: 'Zwift Hub, Wahoo Kickr, Tacx, Elite... Pilote la résistance ERG automatiquement.'
    },
    {
      key: 'powerMeter',
      title: 'Capteur de puissance vélo',
      sub: 'Pédales, manivelle ou étoile pour mesurer tes Watts en extérieur.'
    },
    {
      key: 'hrMonitor',
      title: 'Cardiofréquencemètre Bluetooth',
      sub: 'Ceinture pectorale ou brassard optique (mesure FC, bTRIMP et intervalles RR).'
    },
    {
      key: 'gpsFit',
      title: 'Compteur GPS / Montre (.FIT)',
      sub: 'Garmin, Wahoo, Hammerhead, Strava... pour importer tes sorties extérieures.'
    }
  ];

  const LEVELS = [
    { id: 'beginner', title: 'Découverte / Reprise', sub: 'Moins d’un an de pratique régulière ou reprise après pause.', wKgM: 2.3, wKgF: 2.0 },
    { id: 'intermediate', title: 'Pratiquant régulier', sub: 'Roule chaque semaine depuis plus d’un an, sorties 1h30–3h.', wKgM: 3.0, wKgF: 2.6 },
    { id: 'trained', title: 'Sportif entraîné', sub: 'Habitué aux intervalles structurés et sorties longues.', wKgM: 3.7, wKgF: 3.2 },
    { id: 'competitive', title: 'Compétiteur confirmé', sub: 'Volume soutenu, cyclosportives ou courses régulières.', wKgM: 4.3, wKgF: 3.8 }
  ];

  function esc(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function estimateTanakaHrMax(age) {
    const a = Math.max(14, Math.min(90, Number(age) || 30));
    return Math.round(208 - 0.7 * a);
  }

  function deriveHrThresholds(hrRest, hrMax) {
    const rest = Math.max(32, Math.min(95, Number(hrRest) || 52));
    const max = Math.max(rest + 40, Math.min(225, Number(hrMax) || 187));
    const span = max - rest;
    return {
      hrLt1: Math.round(rest + 0.72 * span),
      hrCp: Math.round(rest + 0.88 * span)
    };
  }

  function estimateInitialPower(massKg, sex, levelId) {
    const m = Math.max(40, Math.min(140, Number(massKg) || 70));
    const lvl = LEVELS.find(l => l.id === levelId) || LEVELS[1];
    const wKg = sex === 'F' ? lvl.wKgF : lvl.wKgM;
    const cp = Math.max(90, Math.round((m * wKg) / 5) * 5);
    const wPrime = Math.max(10000, Math.min(28000, Math.round((m * (sex === 'F' ? 225 : 265)) / 500) * 500));
    const lt1 = Math.round(0.78 * cp);
    return { cp, wPrime, lt1 };
  }

  /**
   * Adapte dynamiquement toute l'interface selon le matériel et le mode Essentiel/Expert
   */
  function applyProfileToDom(profile) {
    const p = { ...DEFAULT_EXTENDED_PROFILE, ...(profile || {}) };
    const eq = { ...DEFAULT_EXTENDED_PROFILE.equipment, ...(p.equipment || {}) };
    const hasPower = Boolean(eq.trainerFtms || eq.powerMeter);
    const hasTrainer = Boolean(eq.trainerFtms);
    const hasHr = Boolean(eq.hrMonitor);
    const hasOtherSports = Array.isArray(p.otherSports) && p.otherSports.length > 0;

    document.body.dataset.uiMode = p.uiMode === 'expert' ? 'expert' : 'essential';
    document.body.dataset.hasPower = String(hasPower);
    document.body.dataset.hasTrainer = String(hasTrainer);
    document.body.dataset.hasHr = String(hasHr);
    document.body.dataset.hasOtherSports = String(hasOtherSports);
  }

  function normalizeProfile(raw) {
    const merged = {
      ...DEFAULT_EXTENDED_PROFILE,
      ...(raw || {}),
      equipment: {
        ...DEFAULT_EXTENDED_PROFILE.equipment,
        ...((raw && raw.equipment) || {})
      },
      otherSports: Array.isArray(raw?.otherSports) ? [...raw.otherSports] : []
    };
    return merged;
  }

  /* ==========================================================================
     2. ASSISTANT INTERACTIF EN 5 ÉTAPES
     ========================================================================== */
  let overlayEl = null;
  let state = null;

  function ensureOverlay() {
    if (overlayEl) return;
    overlayEl = document.createElement('div');
    overlayEl.id = 'onboarding-modal';
    overlayEl.className = 'modal-overlay';
    overlayEl.setAttribute('role', 'dialog');
    overlayEl.setAttribute('aria-modal', 'true');
    document.body.appendChild(overlayEl);
  }

  /**
   * Ouvre l'assistant d'onboarding.
   * @param {Object} opts
   * @param {Object} opts.currentProfile - Profil existant dans IndexedDB
   * @param {Object} opts.hub - Instance StorageHub
   * @param {Object} opts.fitImporter - Instance FitImporter (optionnel)
   * @param {Object} opts.cyclingEngine - Référence window.CyclingEngine
   * @param {boolean} opts.isRelaunch - true si relancé depuis l'onglet Profil
   * @param {Function} opts.onComplete - Callback(savedProfile, { launchTour })
   */
  function open({ currentProfile, hub, fitImporter, cyclingEngine, isRelaunch = false, onComplete }) {
    ensureOverlay();
    const draft = normalizeProfile(currentProfile);
    if (!draft.hrMax || draft.hrMaxEstimated) {
      draft.hrMax = estimateTanakaHrMax(draft.age);
    }

    state = {
      step: 1,
      totalSteps: 5,
      draft,
      hrMaxInputStr: draft.hrMaxEstimated ? '' : String(draft.hrMax),
      knownFtpStr: draft.cpEstimated ? '' : String(draft.cp),
      knownWprimeStr: draft.cpEstimated ? '' : String(draft.wPrime),
      fitStats: null,
      fitCalibrationMsg: '',
      launchTourAfter: !isRelaunch,
      isRelaunch,
      hub,
      fitImporter,
      ce: cyclingEngine || window.CyclingEngine,
      onComplete
    };

    overlayEl.classList.add('open');
    renderStep();
  }

  function close() {
    if (overlayEl) overlayEl.classList.remove('open');
  }

  function renderStep() {
    const s = state;
    const pct = Math.round((s.step / s.totalSteps) * 100);

    let stepHtml = '';
    if (s.step === 1) stepHtml = renderStep1();
    else if (s.step === 2) stepHtml = renderStep2();
    else if (s.step === 3) stepHtml = renderStep3();
    else if (s.step === 4) stepHtml = renderStep4();
    else stepHtml = renderStep5();

    overlayEl.innerHTML = `
      <div class="modal-box onboarding-box">
        <div class="ob-progress-header">
          <span>Configuration CyclingLab · Étape ${s.step} / ${s.totalSteps}</span>
          <div class="btn-group">
            ${s.isRelaunch
              ? '<button type="button" id="ob-close-relaunch" class="btn btn-ghost btn-sm">Fermer</button>'
              : (s.step === 1 ? '<button type="button" id="ob-skip-all" class="btn btn-ghost btn-sm">Passer</button>' : '')
            }
          </div>
        </div>
        <div class="ob-progress-track">
          <div class="ob-progress-fill" style="width:${pct}%"></div>
        </div>

        <div id="ob-step-body">${stepHtml}</div>

        <div class="ob-footer">
          <div>
            ${s.step > 1 ? '<button type="button" id="ob-prev" class="btn btn-ghost">← Retour</button>' : ''}
          </div>
          <div class="btn-group">
            ${s.step < s.totalSteps
              ? '<button type="button" id="ob-next" class="btn btn-primary">Continuer →</button>'
              : '<button type="button" id="ob-finish" class="btn btn-success btn-lg">Valider et entrer dans CyclingLab</button>'
            }
          </div>
        </div>
      </div>
    `;

    bindStepEvents();
  }

  /* ---------- ÉTAPE 1 : IDENTITÉ & BIOMÉTRIE ---------- */
  function renderStep1() {
    const d = state.draft;
    const tanaka = estimateTanakaHrMax(d.age);
    const hrBadge = state.hrMaxInputStr.trim()
      ? '<span class="badge-soft verified">Mesurée</span>'
      : `<span class="badge-soft estimated">Estimée : ${tanaka} bpm</span>`;

    return `
      <div class="ob-step-title">Bienvenue ! Faisons connaissance</div>
      <div class="ob-step-desc">
        Ces quelques repères servent à calibrer tes zones cardiaques, ton travail en kJ/kg et tes formules de charge. Tout reste stocké 100 % sur ton appareil.
      </div>

      <div class="form-grid">
        <div class="field full">
          <label><span>Prénom (ou pseudo)</span></label>
          <input id="ob-firstname" type="text" maxlength="32" placeholder="Ex : Alex" value="${esc(d.firstName)}" />
        </div>

        <div class="field">
          <label><span>Âge (ans)</span></label>
          <input id="ob-age" type="number" min="14" max="90" value="${d.age}" />
        </div>

        <div class="field">
          <label><span>Sexe (coefficients charge cardiaque)</span></label>
          <select id="ob-sex">
            <option value="M" ${d.sex === 'M' ? 'selected' : ''}>Homme</option>
            <option value="F" ${d.sex === 'F' ? 'selected' : ''}>Femme</option>
          </select>
        </div>

        <div class="field">
          <label><span>Poids (kg)</span></label>
          <input id="ob-mass" type="number" min="35" max="150" step="0.5" value="${d.massKg}" />
        </div>

        <div class="field">
          <label><span>Taille (cm)</span></label>
          <input id="ob-height" type="number" min="130" max="220" value="${d.heightCm}" />
        </div>

        <div class="field">
          <label><span>FC au repos (bpm — optionnel)</span></label>
          <input id="ob-hr-rest" type="number" min="30" max="100" value="${d.hrRest}" />
        </div>

        <div class="field">
          <label>
            <span>FC max connue (bpm)</span>
            <span id="ob-hrmax-badge">${hrBadge}</span>
          </label>
          <input id="ob-hr-max" type="number" min="130" max="225" placeholder="Laisser vide = auto (${tanaka})" value="${esc(state.hrMaxInputStr)}" />
        </div>
      </div>
    `;
  }

  /* ---------- ÉTAPE 2 : PRATIQUE & DISPONIBILITÉS ---------- */
  function renderStep2() {
    const d = state.draft;
    const tid = state.ce?.PrescriptionEngine
      ? state.ce.PrescriptionEngine.selectTidModel(d.weeklyHours)
      : { model: 'PYRAMIDAL_CLASSIC', targetPct: { z1: 75, z2: 17, z3: 8 } };
    const tidLabel = tid.model === 'POLARIZED'
      ? 'Polarisé (82 / 6 / 12 %)'
      : (tid.model === 'PYRAMIDAL_DENSE' ? 'Pyramidal dense (65 / 25 / 10 %)' : 'Pyramidal classique (75 / 17 / 8 %)');

    return `
      <div class="ob-step-title">Ta pratique &amp; ton temps disponible</div>
      <div class="ob-step-desc">
        L’algorithme adapte la répartition des intensités (Pyramidal ou Polarisé) et les semaines d’allègement à ton volume réel.
      </div>

      <div style="font-size:0.79rem;font-weight:800;color:var(--text-soft);margin-bottom:8px;">Discipline principale</div>
      <div class="choice-grid">
        ${DISCIPLINES.map(item => `
          <button type="button" class="choice-card ${d.discipline === item.id ? 'selected' : ''}" data-disc="${item.id}">
            <div class="choice-card-title"><span>${item.title}</span><span>${d.discipline === item.id ? '✓' : ''}</span></div>
            <div class="choice-card-sub">${item.sub}</div>
          </button>
        `).join('')}
      </div>

      <div class="form-grid" style="margin-top:12px;">
        <div class="field">
          <label><span>Séances vélo réalisables / semaine</span><strong id="ob-sess-val">${d.sessionsPerWeek} séances</strong></label>
          <input id="ob-sessions" type="range" min="2" max="7" step="1" value="${d.sessionsPerWeek}" />
        </div>
        <div class="field">
          <label><span>Volume vélo moyen / semaine</span><strong id="ob-hours-val">${d.weeklyHours} h / sem</strong></label>
          <input id="ob-hours" type="range" min="2" max="16" step="0.5" value="${d.weeklyHours}" />
        </div>
      </div>

      <div class="note-item" id="ob-tid-preview" style="margin:12px 0;">
        Modèle conseillé pour <strong>${d.weeklyHours} h/sem</strong> : <strong style="color:var(--accent)">${tidLabel}</strong>.
      </div>

      <div style="font-size:0.79rem;font-weight:800;color:var(--text-soft);margin:14px 0 8px;">
        Pratiques-tu d’autres sports en parallèle ? <span style="color:var(--muted);font-weight:600">(optionnel)</span>
      </div>
      <div class="choice-grid">
        ${OTHER_SPORTS.map(sp => {
          const active = d.otherSports.includes(sp.id);
          return `
            <button type="button" class="choice-card ${active ? 'selected' : ''}" data-other="${sp.id}">
              <div class="choice-card-title"><span>${sp.title}</span><span>${active ? '✓' : ''}</span></div>
              <div class="choice-card-sub">${sp.sub}</div>
            </button>
          `;
        }).join('')}
      </div>
    `;
  }

  /* ---------- ÉTAPE 3 : MATÉRIEL À DISPOSITION ---------- */
  function renderStep3() {
    const eq = state.draft.equipment;
    const hasPower = eq.trainerFtms || eq.powerMeter;

    let adaptMsg = '';
    if (eq.trainerFtms && eq.hrMonitor) {
      adaptMsg = 'Configuration complète : pilotage ERG automatique, jauge W’bal, Mini-LSCT, battements RR et durabilité activés.';
    } else if (!hasPower && eq.hrMonitor) {
      adaptMsg = 'Mode Cardio seul : les contrôles ERG et la jauge W’bal seront masqués pour une interface plus claire centrée sur tes zones FC, bTRIMP et sRPE.';
    } else if (hasPower && !eq.trainerFtms) {
      adaptMsg = 'Mode Capteur de puissance extérieur : courbe CP/W’, durabilité et suivi de charge actifs (commandes ERG masquées).';
    } else {
      adaptMsg = 'Mode découverte : tu peux déjà utiliser le suivi subjectif (Rd), le sRPE et le mode Simulateur — et ajouter un capteur à tout moment dans le Profil.';
    }

    return `
      <div class="ob-step-title">Quel matériel as-tu à disposition ?</div>
      <div class="ob-step-desc">
        Coche ce que tu utilises aujourd’hui. L’interface masquera automatiquement les outils qui ne te concernent pas (modifiable à tout moment).
      </div>

      <div class="choice-grid">
        ${EQUIPMENT_ITEMS.map(item => {
          const on = Boolean(eq[item.key]);
          return `
            <button type="button" class="choice-card ${on ? 'selected' : ''}" data-eq="${item.key}">
              <div class="choice-card-title">
                <span>${item.title}</span>
                <span style="color:${on ? 'var(--accent)' : 'var(--muted)'}">${on ? 'Activé ✓' : 'Non'}</span>
              </div>
              <div class="choice-card-sub">${item.sub}</div>
            </button>
          `;
        }).join('')}
      </div>

      <div class="note-item" style="border-color:var(--green);margin-top:10px;">
        <strong>Adaptation de ton interface :</strong> ${adaptMsg}
      </div>
    `;
  }

  /* ---------- ÉTAPE 4 : NIVEAU & DONNÉES EXISTANTES ---------- */
  function renderStep4() {
    const d = state.draft;
    const hasPower = d.equipment.trainerFtms || d.equipment.powerMeter;

    const modeCards = [
      { id: 'fit', title: 'Importer des fichiers .FIT', sub: 'Calibre automatiquement tes courbes et CP/W’ depuis ton historique.' },
      { id: 'known', title: 'Je connais ma FTP ou CP', sub: 'Saisis directement ta puissance de référence connue.' },
      { id: 'unknown', title: 'Je ne connais pas mes valeurs', sub: 'Estimation prudente par niveau + semaine de découverte.' }
    ];

    let subPanel = '';
    if (d.dataSourceMode === 'fit') {
      subPanel = `
        <div id="ob-fit-dropzone" class="fit-dropzone" style="margin-top:10px;margin-bottom:8px;">
          <div>
            <div style="font-weight:800;font-size:0.9rem;">Glisse-dépose tes fichiers .FIT ou .FIT.GZ ici</div>
            <div style="font-size:0.78rem;color:var(--muted);margin-top:2px;">
              Idéalement 5 à 30 sorties récentes (60 derniers jours) pour calibrer CP/W’ et ta charge initiale.
            </div>
          </div>
          <label class="btn btn-primary btn-sm" style="cursor:pointer;">
            Choisir des fichiers .FIT
            <input id="ob-fit-input" type="file" accept=".fit,.gz" multiple style="display:none" />
          </label>
          <div id="ob-fit-prog-wrap" class="fit-progress-wrap ${state.fitStats ? 'active' : ''}">
            <div class="fit-progress-track">
              <div id="ob-fit-prog-fill" class="fit-progress-fill" style="width:${state.fitStats ? '100%' : '0%'}"></div>
            </div>
            <div id="ob-fit-log" class="fit-log">${state.fitCalibrationMsg || 'En attente de fichiers...'}</div>
          </div>
        </div>
      `;
    } else if (d.dataSourceMode === 'known') {
      const autoWp = Math.round((d.massKg * (d.sex === 'F' ? 225 : 265)) / 500) * 500;
      subPanel = `
        <div class="form-grid" style="margin-top:12px;">
          <div class="field">
            <label>
              <span class="field-label-left">
                FTP ou Puissance Critique (W)
                <button type="button" class="help-trigger" data-help="cp_wprime" aria-label="Aide CP">?</button>
              </span>
            </label>
            <input id="ob-known-ftp" type="number" min="70" max="550" placeholder="Ex : 250" value="${esc(state.knownFtpStr)}" />
          </div>
          <div class="field">
            <label><span>Réserve W’ en Joules (optionnel)</span></label>
            <input id="ob-known-wprime" type="number" min="6000" max="35000" step="500" placeholder="Auto : ${autoWp} J" value="${esc(state.knownWprimeStr)}" />
          </div>
        </div>
        <div class="note-item" style="margin-top:10px;">
          Si seule ta FTP est connue, l’appli initialise CP = FTP, LT1 ≈ 78 % de CP et W’ ≈ ${(autoWp / 1000).toFixed(1)} kJ (tu pourras l’affiner ensuite).
        </div>
      `;
    } else {
      const est = estimateInitialPower(d.massKg, d.sex, d.level);
      subPanel = `
        <div class="choice-grid" style="margin-top:12px;">
          ${LEVELS.map(l => `
            <button type="button" class="choice-card ${d.level === l.id ? 'selected' : ''}" data-lvl="${l.id}">
              <div class="choice-card-title"><span>${l.title}</span><span>${d.level === l.id ? '✓' : ''}</span></div>
              <div class="choice-card-sub">${l.sub}</div>
            </button>
          `).join('')}
        </div>
        ${hasPower
          ? `<div class="note-item">Point de départ estimé pour ${d.massKg} kg : <strong>CP ≈ ${est.cp} W</strong> · <strong>LT1 ≈ ${est.lt1} W</strong> <span class="badge-soft estimated" style="margin-left:6px;">À affiner en Semaine 1</span></div>`
          : `<div class="note-item">Pas de capteur de puissance déclaré : tes entraînements seront guidés sur tes <strong>zones cardiaques</strong> et ton ressenti (sRPE).</div>`
        }
      `;
    }

    return `
      <div class="ob-step-title">Tes repères de départ</div>
      <div class="ob-step-desc">
        Choisis la situation qui te correspond le mieux — aucune mesure préalable n’est obligatoire pour démarrer.
      </div>

      <div class="grid-3">
        ${modeCards.map(c => `
          <button type="button" class="choice-card ${d.dataSourceMode === c.id ? 'selected' : ''}" data-dmode="${c.id}">
            <div class="choice-card-title"><span>${c.title}</span></div>
            <div class="choice-card-sub">${c.sub}</div>
          </button>
        `).join('')}
      </div>

      ${subPanel}
    `;
  }

  /* ---------- ÉTAPE 5 : RÉCAPITULATIF PERSONNALISÉ ---------- */
  function renderStep5() {
    const p = finalizeDraft(false);
    const hasPower = p.equipment.trainerFtms || p.equipment.powerMeter;
    const tid = state.ce?.PrescriptionEngine
      ? state.ce.PrescriptionEngine.selectTidModel(p.weeklyHours)
      : { model: 'PYRAMIDAL_CLASSIC', targetPct: { z1: 75, z2: 17, z3: 8 } };
    const tidName = tid.model === 'POLARIZED' ? 'Polarisé' : (tid.model === 'PYRAMIDAL_DENSE' ? 'Pyramidal dense' : 'Pyramidal classique');
    const rhythm = p.otherSports.length >= 2 ? '2:1 (2 sem. charge / 1 sem. récup)' : '3:1 (3 sem. charge / 1 sem. récup)';
    const greet = p.firstName ? `Ton profil est prêt, ${esc(p.firstName)} !` : 'Ton profil personnalisé est prêt !';

    const eqActive = EQUIPMENT_ITEMS.filter(i => p.equipment[i.key]).map(i => i.title.split(' (')[0]);

    return `
      <div class="ob-step-title">${greet}</div>
      <div class="ob-step-desc">
        Vérifie tes 3 zones physiologiques et choisis ton niveau de détail d’interface. Tout reste modifiable dans l’onglet Profil.
      </div>

      <div class="grid-3" style="margin-bottom:14px;">
        <div class="kpi-mini">
          <div class="k-lbl">Modèle hebdo</div>
          <div class="k-val" style="font-size:1rem;color:var(--accent)">${tidName}</div>
          <div style="font-size:0.74rem;color:var(--muted);margin-top:2px;">${p.sessionsPerWeek} séances · ${p.weeklyHours} h/sem</div>
        </div>
        <div class="kpi-mini">
          <div class="k-lbl">Rythme conseillé</div>
          <div class="k-val" style="font-size:0.95rem;">${rhythm.split(' (')[0]}</div>
          <div style="font-size:0.74rem;color:var(--muted);margin-top:2px;">${p.otherSports.length ? `+ ${p.otherSports.length} autre(s) sport(s)` : 'Cyclisme principal'}</div>
        </div>
        <div class="kpi-mini">
          <div class="k-lbl">Matériel actif</div>
          <div class="k-val" style="font-size:0.86rem;">${eqActive.length ? eqActive.length + ' activé(s)' : 'Mode libre'}</div>
          <div style="font-size:0.72rem;color:var(--muted);margin-top:2px;">${eqActive.slice(0, 2).join(', ') || 'Simulateur'}</div>
        </div>
      </div>

      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:6px;">
        <strong style="font-size:0.82rem;color:var(--text-soft);text-transform:uppercase;">Tes 3 zones d’entraînement</strong>
        ${hasPower
          ? (p.cpEstimated ? '<span class="badge-soft estimated">Puissance estimée — à affiner</span>' : '<span class="badge-soft verified">Puissance calibrée</span>')
          : (p.hrMaxEstimated ? '<span class="badge-soft estimated">Zones FC estimées (Tanaka)</span>' : '<span class="badge-soft verified">Zones FC mesurées</span>')
        }
      </div>

      <div class="zone-summary-list">
        <div class="zone-row z1">
          <div>
            <strong style="color:var(--z1)">Zone 1 · Endurance fondamentale</strong>
            <div style="font-size:0.76rem;color:var(--muted)">Base aérobie, durabilité et récupération</div>
          </div>
          <div style="text-align:right;font-weight:800;">
            ${hasPower ? `<div>&lt; ${p.lt1} W</div>` : ''}
            <div style="font-size:0.8rem;color:var(--muted)">&lt; ${p.hrLt1} bpm</div>
          </div>
        </div>

        <div class="zone-row z2">
          <div>
            <strong style="color:var(--z2)">Zone 2 · Tempo &amp; Seuil (Heavy)</strong>
            <div style="font-size:0.76rem;color:var(--muted)">Sweet Spot, Force et extension de CP</div>
          </div>
          <div style="text-align:right;font-weight:800;">
            ${hasPower ? `<div>${p.lt1} – ${p.cp} W</div>` : ''}
            <div style="font-size:0.8rem;color:var(--muted)">${p.hrLt1} – ${p.hrCp} bpm</div>
          </div>
        </div>

        <div class="zone-row z3">
          <div>
            <strong style="color:var(--z3)">Zone 3 · Haute intensité (VO2max / W’)</strong>
            <div style="font-size:0.76rem;color:var(--muted)">Intervalles 30/30, PMA et capacité anaérobie</div>
          </div>
          <div style="text-align:right;font-weight:800;">
            ${hasPower ? `<div>&gt; ${p.cp} W <span style="font-size:0.76rem;color:var(--purple)">(W’ ${(p.wPrime / 1000).toFixed(1)} kJ)</span></div>` : ''}
            <div style="font-size:0.8rem;color:var(--muted)">&gt; ${p.hrCp} bpm (max ${p.hrMax})</div>
          </div>
        </div>
      </div>

      <div style="font-size:0.79rem;font-weight:800;color:var(--text-soft);margin:14px 0 8px;">Interface souhaitée (modifiable en 1 clic)</div>
      <div class="choice-grid">
        <button type="button" class="choice-card ${p.uiMode === 'essential' ? 'selected' : ''}" data-uimode="essential">
          <div class="choice-card-title"><span>Mode Essentiel</span><span>${p.uiMode === 'essential' ? '✓' : ''}</span></div>
          <div class="choice-card-sub">Vocabulaire clair et épuré pour se concentrer sur sa séance (recommandé).</div>
        </button>
        <button type="button" class="choice-card ${p.uiMode === 'expert' ? 'selected' : ''}" data-uimode="expert">
          <div class="choice-card-title"><span>Mode Expert</span><span>${p.uiMode === 'expert' ? '✓' : ''}</span></div>
          <div class="choice-card-sub">Affiche toutes les métriques brutes : Z-scores, eLoad3, bTRIMP, ln(rMSSD), OLS.</div>
        </button>
      </div>

      <label style="display:flex;align-items:center;gap:9px;font-size:0.84rem;color:var(--text-soft);margin-top:10px;cursor:pointer;">
        <input id="ob-launch-tour" type="checkbox" ${state.launchTourAfter ? 'checked' : ''} />
        <span>Lancer la visite guidée rapide (5 étapes) pour découvrir l’interface</span>
      </label>
    `;
  }

  /* ==========================================================================
     3. VALIDATION & SAUVEGARDE DU BROUILLON
     ========================================================================== */
  function syncCurrentStepInputs() {
    const d = state.draft;

    if (state.step === 1) {
      d.firstName = (document.getElementById('ob-firstname')?.value || '').trim();
      d.age = Math.max(14, Math.min(90, parseInt(document.getElementById('ob-age')?.value, 10) || 30));
      d.sex = document.getElementById('ob-sex')?.value === 'F' ? 'F' : 'M';
      d.massKg = Math.max(35, Math.min(150, parseFloat(document.getElementById('ob-mass')?.value) || 70));
      d.heightCm = Math.max(130, Math.min(220, parseInt(document.getElementById('ob-height')?.value, 10) || 175));
      d.hrRest = Math.max(30, Math.min(100, parseInt(document.getElementById('ob-hr-rest')?.value, 10) || 52));

      state.hrMaxInputStr = (document.getElementById('ob-hr-max')?.value || '').trim();
      const parsedHrMax = parseInt(state.hrMaxInputStr, 10);
      if (Number.isFinite(parsedHrMax) && parsedHrMax >= 130 && parsedHrMax <= 225) {
        d.hrMax = parsedHrMax;
        d.hrMaxEstimated = false;
      } else {
        d.hrMax = estimateTanakaHrMax(d.age);
        d.hrMaxEstimated = true;
      }
      const thr = deriveHrThresholds(d.hrRest, d.hrMax);
      d.hrLt1 = thr.hrLt1;
      d.hrCp = thr.hrCp;
    } else if (state.step === 2) {
      d.sessionsPerWeek = parseInt(document.getElementById('ob-sessions')?.value, 10) || 4;
      d.weeklyHours = parseFloat(document.getElementById('ob-hours')?.value) || 6;
    } else if (state.step === 4) {
      if (d.dataSourceMode === 'known') {
        state.knownFtpStr = (document.getElementById('ob-known-ftp')?.value || '').trim();
        state.knownWprimeStr = (document.getElementById('ob-known-wprime')?.value || '').trim();
      }
    } else if (state.step === 5) {
      const cb = document.getElementById('ob-launch-tour');
      if (cb) state.launchTourAfter = cb.checked;
    }
  }

  function finalizeDraft(markDone = true) {
    const d = { ...state.draft, equipment: { ...state.draft.equipment }, otherSports: [...state.draft.otherSports] };

    // Mise à jour finale des seuils FC
    const hrThr = deriveHrThresholds(d.hrRest, d.hrMax);
    d.hrLt1 = hrThr.hrLt1;
    d.hrCp = hrThr.hrCp;

    // Résolution finale CP / W' / LT1 selon le choix étape 4
    if (d.dataSourceMode === 'known') {
      const ftp = parseFloat(state.knownFtpStr);
      if (Number.isFinite(ftp) && ftp >= 70 && ftp <= 550) {
        d.cp = Math.round(ftp);
        const wp = parseInt(state.knownWprimeStr, 10);
        d.wPrime = (Number.isFinite(wp) && wp >= 6000 && wp <= 35000)
          ? wp
          : Math.round((d.massKg * (d.sex === 'F' ? 225 : 265)) / 500) * 500;
        d.lt1 = Math.round(0.78 * d.cp);
        d.cpEstimated = false;
        d.cpSource = 'USER_FTP';
      } else {
        const est = estimateInitialPower(d.massKg, d.sex, d.level);
        Object.assign(d, est, { cpEstimated: true, cpSource: 'ESTIMATED' });
      }
    } else if (d.dataSourceMode === 'unknown') {
      const est = estimateInitialPower(d.massKg, d.sex, d.level);
      Object.assign(d, est, { cpEstimated: true, cpSource: 'ESTIMATED' });
    } else if (d.dataSourceMode === 'fit' && d.cpSource !== 'FIT_OLS') {
      const est = estimateInitialPower(d.massKg, d.sex, d.level);
      Object.assign(d, est, { cpEstimated: true, cpSource: 'ESTIMATED' });
    }

    if (markDone) d.onboardingDone = true;
    return d;
  }

  async function handleOnboardingFitUpload(fileList) {
    if (!fileList || fileList.length === 0 || !state.fitImporter) return;
    const progWrap = document.getElementById('ob-fit-prog-wrap');
    const progFill = document.getElementById('ob-fit-prog-fill');
    const logEl = document.getElementById('ob-fit-log');
    if (progWrap) progWrap.classList.add('active');
    if (progFill) progFill.style.width = '0%';
    if (logEl) logEl.textContent = `Analyse de ${fileList.length} fichier(s)...`;

    // Utilise un profil provisoire cohérent pour la passe d'import
    const tempProfile = finalizeDraft(false);
    const stats = await state.fitImporter.importBatch(fileList, tempProfile, ({ done, total, currentFile }) => {
      if (progFill) progFill.style.width = `${total > 0 ? Math.round((done / total) * 100) : 100}%`;
      if (logEl && currentFile) logEl.textContent = `[${done + 1}/${total}] ${currentFile}`;
    });

    state.fitStats = stats;
    let msg = `<strong style="color:var(--green)">${stats.imported} sortie(s) importée(s)</strong>`;
    if (stats.duplicates > 0) msg += ` · ${stats.duplicates} doublon(s)`;
    if (stats.hrOnly > 0) msg += ` · ${stats.hrOnly} cardio seul`;

    // Tentative de calibration automatique CP / W' sur les 60 derniers jours
    if (state.hub && state.ce) {
      try {
        const mmpList = await state.hub.getAllMmp();
        const cut60 = Date.now() - 60 * 86400000;
        const bestByDur = {};
        for (const m of mmpList) {
          if (new Date(m.dateIso).getTime() < cut60) continue;
          for (const [dur, p] of Object.entries(m.fresh || {})) {
            if (p > (bestByDur[dur] || 0)) bestByDur[dur] = p;
          }
        }
        const mmpPoints = Object.entries(bestByDur).map(([t, p]) => ({ t: Number(t), p }));
        const anchors = state.ce.CapacityModel.selectAnchorsFromMmp(mmpPoints, null).anchors;
        const fit = state.ce.CapacityModel.fitCriticalPower(anchors);
        if (fit.accepted) {
          state.draft.cp = Math.round(fit.cp);
          state.draft.wPrime = fit.wPrime;
          state.draft.lt1 = Math.round(0.78 * state.draft.cp);
          state.draft.cpEstimated = false;
          state.draft.cpSource = 'FIT_OLS';
          msg += ` — <strong style="color:var(--accent)">CP calibrée automatiquement : ${state.draft.cp} W · W’ ${(state.draft.wPrime / 1000).toFixed(1)} kJ !</strong>`;
        } else if (stats.imported > 0) {
          msg += ' — Historique chargé (estimation prudente conservée faute d’efforts maximaux 3–20 min).';
        }
      } catch (err) {
        console.warn('Calibration auto post-FIT :', err);
      }
    }

    state.fitCalibrationMsg = msg;
    if (progFill) progFill.style.width = '100%';
    if (logEl) logEl.innerHTML = msg;
  }

  /* ==========================================================================
     4. LIAISON DES ÉVÉNEMENTS PAR ÉTAPE
     ========================================================================== */
  function bindStepEvents() {
    const prevBtn = document.getElementById('ob-prev');
    const nextBtn = document.getElementById('ob-next');
    const finishBtn = document.getElementById('ob-finish');
    const closeBtn = document.getElementById('ob-close-relaunch');
    const skipBtn = document.getElementById('ob-skip-all');

    if (prevBtn) {
      prevBtn.addEventListener('click', () => {
        syncCurrentStepInputs();
        state.step = Math.max(1, state.step - 1);
        renderStep();
      });
    }

    if (nextBtn) {
      nextBtn.addEventListener('click', () => {
        syncCurrentStepInputs();
        // Si l'utilisateur n'a ni home trainer ni capteur puissance, on évite le mode 'known' par défaut à l'étape 4
        if (state.step === 3) {
          const hasPower = state.draft.equipment.trainerFtms || state.draft.equipment.powerMeter;
          if (!hasPower && state.draft.dataSourceMode === 'known') {
            state.draft.dataSourceMode = state.draft.equipment.gpsFit ? 'fit' : 'unknown';
          } else if (state.draft.equipment.gpsFit && !state.isRelaunch && state.draft.dataSourceMode === 'unknown') {
            state.draft.dataSourceMode = 'fit';
          }
        }
        state.step = Math.min(state.totalSteps, state.step + 1);
        renderStep();
      });
    }

    if (closeBtn) {
      closeBtn.addEventListener('click', close);
    }

    if (skipBtn) {
      skipBtn.addEventListener('click', async () => {
        const defaultProf = finalizeDraft(true);
        if (state.hub) await state.hub.saveProfile(defaultProf);
        applyProfileToDom(defaultProf);
        close();
        if (typeof state.onComplete === 'function') state.onComplete(defaultProf, { launchTour: false });
      });
    }

    if (finishBtn) {
      finishBtn.addEventListener('click', async () => {
        syncCurrentStepInputs();
        const finalProf = finalizeDraft(true);
        if (state.hub) await state.hub.saveProfile(finalProf);
        applyProfileToDom(finalProf);
        close();
        if (typeof state.onComplete === 'function') {
          state.onComplete(finalProf, { launchTour: state.launchTourAfter });
        }
      });
    }

    // Interactions temps réel Étape 1 (Tanaka live)
    if (state.step === 1) {
      const ageEl = document.getElementById('ob-age');
      const hrMaxEl = document.getElementById('ob-hr-max');
      const badgeEl = document.getElementById('ob-hrmax-badge');
      const updateHrPreview = () => {
        const tanaka = estimateTanakaHrMax(ageEl.value);
        hrMaxEl.placeholder = `Laisser vide = auto (${tanaka})`;
        badgeEl.innerHTML = hrMaxEl.value.trim()
          ? '<span class="badge-soft verified">Mesurée</span>'
          : `<span class="badge-soft estimated">Estimée : ${tanaka} bpm</span>`;
      };
      ageEl.addEventListener('input', updateHrPreview);
      hrMaxEl.addEventListener('input', updateHrPreview);
    }

    // Interactions Étape 2
    if (state.step === 2) {
      overlayEl.querySelectorAll('[data-disc]').forEach(btn => {
        btn.addEventListener('click', () => {
          syncCurrentStepInputs();
          state.draft.discipline = btn.dataset.disc;
          renderStep();
        });
      });
      overlayEl.querySelectorAll('[data-other]').forEach(btn => {
        btn.addEventListener('click', () => {
          syncCurrentStepInputs();
          const id = btn.dataset.other;
          const idx = state.draft.otherSports.indexOf(id);
          if (idx >= 0) state.draft.otherSports.splice(idx, 1);
          else state.draft.otherSports.push(id);
          renderStep();
        });
      });
      document.getElementById('ob-sessions').addEventListener('input', (e) => {
        document.getElementById('ob-sess-val').textContent = `${e.target.value} séances`;
      });
      document.getElementById('ob-hours').addEventListener('input', (e) => {
        const h = parseFloat(e.target.value);
        document.getElementById('ob-hours-val').textContent = `${h} h / sem`;
        const tid = state.ce?.PrescriptionEngine
          ? state.ce.PrescriptionEngine.selectTidModel(h)
          : { model: 'PYRAMIDAL_CLASSIC' };
        const lbl = tid.model === 'POLARIZED'
          ? 'Polarisé (82 / 6 / 12 %)'
          : (tid.model === 'PYRAMIDAL_DENSE' ? 'Pyramidal dense (65 / 25 / 10 %)' : 'Pyramidal classique (75 / 17 / 8 %)');
        document.getElementById('ob-tid-preview').innerHTML =
          `Modèle conseillé pour <strong>${h} h/sem</strong> : <strong style="color:var(--accent)">${lbl}</strong>.`;
      });
    }

    // Interactions Étape 3
    if (state.step === 3) {
      overlayEl.querySelectorAll('[data-eq]').forEach(btn => {
        btn.addEventListener('click', () => {
          const k = btn.dataset.eq;
          state.draft.equipment[k] = !state.draft.equipment[k];
          renderStep();
        });
      });
    }

    // Interactions Étape 4
    if (state.step === 4) {
      overlayEl.querySelectorAll('[data-dmode]').forEach(btn => {
        btn.addEventListener('click', () => {
          syncCurrentStepInputs();
          state.draft.dataSourceMode = btn.dataset.dmode;
          renderStep();
        });
      });
      overlayEl.querySelectorAll('[data-lvl]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.draft.level = btn.dataset.lvl;
          renderStep();
        });
      });

      const dz = document.getElementById('ob-fit-dropzone');
      const fin = document.getElementById('ob-fit-input');
      if (dz && fin) {
        ['dragenter', 'dragover'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.add('dragover'); }));
        ['dragleave', 'drop'].forEach(ev => dz.addEventListener(ev, (e) => { e.preventDefault(); dz.classList.remove('dragover'); }));
        dz.addEventListener('drop', (e) => handleOnboardingFitUpload(e.dataTransfer.files));
        fin.addEventListener('change', (e) => { handleOnboardingFitUpload(e.target.files); e.target.value = ''; });
      }
    }

    // Interactions Étape 5
    if (state.step === 5) {
      overlayEl.querySelectorAll('[data-uimode]').forEach(btn => {
        btn.addEventListener('click', () => {
          syncCurrentStepInputs();
          state.draft.uiMode = btn.dataset.uimode;
          renderStep();
        });
      });
    }
  }

  return {
    DEFAULT_EXTENDED_PROFILE,
    EQUIPMENT_ITEMS,
    DISCIPLINES,
    OTHER_SPORTS,
    estimateTanakaHrMax,
    deriveHrThresholds,
    estimateInitialPower,
    normalizeProfile,
    applyProfileToDom,
    open,
    close
  };
});
