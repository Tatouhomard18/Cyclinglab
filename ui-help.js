/**
 * ============================================================================
 * UI-HELP.JS — Dictionnaire pédagogique, Infobulles tactiles & Visite guidée
 * ============================================================================
 * - 26 fiches structurées en 3 points : En clair / Comment l'interpréter / Action
 * - Délégation automatique sur tout élément [data-help="cle"]
 * - Popover intelligent sur PC, Bottom Sheet glissante sur mobile
 * - Visite guidée Spotlight (5 étapes) avec bascule d'onglet synchronisée
 * ============================================================================
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.UiHelp = factory();
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ==========================================================================
     1. DICTIONNAIRE PÉDAGOGIQUE (26 FICHES)
     ========================================================================== */
  const HELP_DICTIONARY = {
    /* --- Navigation & Modes --- */
    ui_mode: {
      title: 'Mode Essentiel vs Mode Expert',
      subtitle: 'Niveau de détail de l’interface',
      plain: 'Le mode Essentiel affiche uniquement les indicateurs directement utiles à ta séance avec un vocabulaire clair. Le mode Expert dévoile les variables physiologiques brutes.',
      interpret: 'Reste en mode Essentiel au quotidien pour une lecture rapide. Passe en mode Expert si tu veux inspecter les Z-scores, eLoad3, bTRIMP, ln(rMSSD) ou la régression OLS.',
      action: 'Tous les calculs scientifiques tournent à l’identique en arrière-plan quel que soit le mode affiché.'
    },
    wake_lock: {
      title: 'Maintien d’écran allumé (Wake Lock)',
      subtitle: 'Confort en cours de séance',
      plain: 'Empêche ton téléphone ou ton ordinateur de se mettre en veille tant que tu pédales.',
      interpret: 'Quand la pastille est orange ("Écran : Allumé"), l’écran reste actif sans avoir besoin de toucher le téléphone avec les mains humides.',
      action: 'S’active automatiquement au démarrage d’une séance live et se coupe en pause ou en fin de séance pour économiser la batterie.'
    },
    ble_sensors: {
      title: 'Capteurs Bluetooth (Home Trainer & Cardio)',
      subtitle: 'Web Bluetooth natif',
      plain: 'Connecte directement ton home trainer (FTMS) et/ou ta ceinture cardio (avec battements RR) sans installer de logiciel tiers.',
      interpret: 'Pastille verte = capteur connecté et actif. Si tu utilises un home trainer, ferme d’abord les autres applis (Zwift, Garmin) qui pourraient bloquer la connexion.',
      action: 'Si tu n’as pas de home trainer sous la main, tu peux tout tester ou rouler avec la ceinture cardio seule (ou le mode Simulateur).'
    },

    /* --- Onglet Aujourd'hui --- */
    tab_today: {
      title: 'Écran « Aujourd’hui »',
      subtitle: 'Ton point de départ avant chaque sortie',
      plain: 'Réunit ton check-in rapide du matin (15 secondes) et la séance recommandée, automatiquement ajustée à ta forme réelle.',
      interpret: 'Prends l’habitude de valider tes 4 curseurs avant de rouler : le ressenti subjectif est scientifiquement le marqueur le plus sensible de la fatigue.',
      action: 'Calcule ton feu du jour (Vert, Orange ou Rouge) et adapte le volume ou l’intensité de la séance prévue avant de la lancer.'
    },
    checkin_subjective: {
      title: 'Check-in subjectif (4 curseurs)',
      subtitle: 'Sommeil · Jambes · Stress · Motivation',
      plain: 'Quatre notes rapides de 1 (très mauvais) à 5 (excellent) pour capter ton état de fraîcheur physique et mentale.',
      interpret: 'La littérature scientifique montre que ces 4 notes détectent la fatigue accumulée plus tôt que la fréquence cardiaque seule.',
      action: 'Pèse pour 45 % de ton score de forme Rd. Une chute brutale déclenche un veto de sécurité (feu Rouge) même si tes chiffres semblent bons.'
    },
    hrv_morning: {
      title: 'HRV matinale — ln(rMSSD)',
      subtitle: 'Optionnel · Variabilité cardiaque au réveil',
      plain: 'Mesure la finesse de régulation de ton système nerveux autonome au réveil (exprimée en logarithme naturel du rMSSD, souvent entre 3,2 et 4,8).',
      interpret: 'Une valeur isolée varie beaucoup : l’appli regarde uniquement ta moyenne glissante sur 7 jours comparée à ta normale sur 28 jours.',
      action: 'Si tu ne la mesures pas, laisse simplement la case vide : son poids est automatiquement redistribué sur tes autres marqueurs.'
    },
    other_srpe: {
      title: 'Charge hors-vélo du jour (sRPE)',
      subtitle: 'Musculation, course, natation, randonnée…',
      plain: 'Permet de comptabiliser la fatigue de tes autres sports avec une formule simple : Effort ressenti (sur 10) × Durée en minutes.',
      interpret: 'Exemple : 45 min de renforcement musculaire ressenti à 6/10 = 270 points. Une séance intense dans un autre sport compte dans ta récupération globale.',
      action: 'S’ajoute à ta courbe de charge globale (CTL/ATL) et évite que l’appli te propose un bloc vélo épuisant le lendemain d’une grosse séance ailleurs.'
    },
    readiness_rd: {
      title: 'Score d’état de forme (Rd)',
      subtitle: 'Synthèse sur 100 + Feux de décision',
      plain: 'Indice de 0 à 100 (centré autour de 70 en état normal) qui fusionne ton ressenti, ta charge récente, ton dernier Mini-LSCT et ton éventuelle HRV.',
      interpret: 'Vert (≥ 62) : feu vert complet. Orange (48 à 61) : on allège ou on adoucit la séance. Rouge (< 48 ou veto) : repos ou récupération très douce.',
      action: 'Durant les 7 premiers jours (phase d’apprentissage), le score utilise des seuils prudents avant de passer sur tes propres normales sur 28 jours.'
    },
    workout_day: {
      title: 'Séance du jour & Adaptation',
      subtitle: 'Paramétrée sur tes zones réelles',
      plain: 'Choisis le type de séance prévue et le temps dont tu disposes : chaque bloc est calculé sur ton profil individuel (et non sur un pourcentage générique).',
      interpret: 'Regarde le bandeau de notes sous le graphique : il t’explique exactement pourquoi la séance est maintenue, raccourcie ou adoucie.',
      action: 'Si ton temps disponible est court, l’appli raccourcit l’échauffement et préserve la qualité du bloc clé plutôt que de tout diluer.'
    },
    mini_lsct: {
      title: 'Échauffement-test Mini-LSCT (11 min)',
      subtitle: 'Sonde de forme sous-maximale (55 % / 75 % CP + 60 s repos)',
      plain: 'Un échauffement standardisé qui sert aussi de thermomètre physiologique : 5 min faciles, 5 min soutenues modérées, puis 1 min immobile sur le vélo.',
      interpret: 'FC en baisse + effort facile = tu progresses. FC en baisse + effort anormalement dur = paradoxe de fatigue (overreaching) !',
      action: 'À faire 1 à 2 fois par semaine dans les mêmes conditions (ventilateur identique). En cas d’alerte fatigue, l’appli propose de basculer la séance en endurance douce.'
    },

    /* --- Onglet Séance (Cockpit Live) --- */
    tab_live: {
      title: 'Cockpit Live (Séance)',
      subtitle: 'Lecture à distance & pilotage temps réel',
      plain: 'Affiche tes données clés en grand format, pilote la résistance du home trainer seconde par seconde et surveille ta physiologie en direct.',
      interpret: 'Les couleurs reflètent tes 3 domaines physiologiques : Bleu (Zone 1 endurance), Jaune (Zone 2 tempo/seuil), Rouge (Zone 3 haute intensité).',
      action: 'Enregistre toute la séance à 1 Hz (puissance, FC, cadence, battements RR) pour alimenter ton suivi et exporter en .TCX.'
    },
    power_zones: {
      title: 'Les 3 Domaines Physiologiques (Z1 / Z2 / Z3)',
      subtitle: 'Frontières réelles : LT1 et CP',
      plain: 'Plutôt que 7 zones arbitraires, la physiologie distingue 3 régimes réels séparés par ton premier seuil (LT1) et ta Puissance Critique (CP).',
      interpret: 'Z1 (< LT1) : endurance durable. Z2 (LT1 à CP) : effort soutenu stabilisable mais coûteux. Z3 (> CP) : haute intensité qui consomme ta réserve W’.',
      action: 'Chaque minute passée dans ces 3 domaines est comptabilisée séparément pour équilibrer ton entraînement.'
    },
    wbal: {
      title: 'Réserve d’effort W’bal (Anaérobie)',
      subtitle: 'Jauge temps réel au-dessus de CP',
      plain: 'Représente ta « batterie » d’énergie disponible au-dessus de ta Puissance Critique (CP), exprimée en kilojoules (kJ).',
      interpret: 'Elle se vide dès que tu dépasses CP et se recharge exponentiellement dès que tu repasses en dessous. Les repères 15 %, 30 % et 65 % servent de garde-fous.',
      action: 'Si ta jauge chute sous 15 % trop tôt dans un intervalle, l’autorégulation réduit la cible ERG de 5 % pour sauver la qualité de la séance.'
    },
    ef_drift: {
      title: 'Efficacité aérobie (EF) & Dérive cardiaque',
      subtitle: 'Ratio Puissance / Fréquence Cardiaque',
      plain: 'L’EF divise tes Watts par tes battements cardiaques. La dérive mesure de combien ce ratio baisse au fil d’une sortie régulière.',
      interpret: 'Moins de 3,5 % de dérive sur une sortie longue = excellente endurance. Au-dessus de 5–7 %, ton corps glisse progressivement hors de la zone facile.',
      action: 'En séance Z1, si la dérive persiste au-delà de 5 % (pense à vérifier ton ventilateur et ton hydratation), l’appli propose d’abaisser légèrement les Watts.'
    },
    rr_intervals: {
      title: 'Intervalles RR en direct',
      subtitle: 'Temps milliseconde entre deux battements',
      plain: 'Contrairement à la FC moyenne par minute, les intervalles RR captent la durée précise de chaque battement cardiaque.',
      interpret: 'Un point rouge qui pulse indique que ta ceinture transmet bien les battements bruts. Les valeurs aberrantes (artefacts > 20 %) sont filtrées automatiquement.',
      action: 'Utilisé pendant la minute de repos du Mini-LSCT pour calculer ta récupération vagale ln(rMSSD 60s).'
    },
    erg_autoreg: {
      title: 'Autorégulation ERG intelligente',
      subtitle: 'Filet de sécurité sur home trainer',
      plain: 'Surveille ta cadence, ta jauge W’bal et ta dérive cardiaque pour ajuster la résistance du home trainer avant que tu ne craques complètement.',
      interpret: 'Protège notamment contre la « spirale de la mort » en mode ERG (quand la cadence chute sous 65 RPM et que la pédale se bloque).',
      action: 'Chaque ajustement est plafonné (-15 % max), affiché clairement avec sa raison et annulable en un clic.'
    },

    /* --- Onglet Suivi (Hub & Historique) --- */
    tab_history: {
      title: 'Hub & Historique',
      subtitle: 'Analyse de charge, durabilité et progression',
      plain: 'Centralise tes séances réalisées ici et tes sorties extérieures (.FIT) stockées localement sur ton appareil (zéro donnée envoyée sur un serveur).',
      interpret: 'Survole n’importe quel point des graphiques (ou touche-le sur mobile) pour lire les valeurs détaillées et les alertes.',
      action: 'Recalcule automatiquement tes courbes de charge, ta durabilité et détecte les signaux de progression.'
    },
    fit_import: {
      title: 'Import de fichiers .FIT / .FIT.GZ',
      subtitle: 'Garmin, Wahoo, Zwift, Strava…',
      plain: 'Permet d’intégrer tes sorties extérieures (route, VTT) ou ton historique passé en glissant tes fichiers directement dans la zone dédiée.',
      interpret: 'Les doublons sont ignorés automatiquement. Les sorties sans capteur de puissance (cardio seul) alimentent tout de même ta charge cardiaque.',
      action: 'Décode tes fichiers en arrière-plan (Web Worker) sans figer l’écran et calibre immédiatement tes courbes de charge et de durabilité.'
    },
    ctl_atl: {
      title: 'Charge Chronique (CTL) vs Aiguë (ATL)',
      subtitle: 'Moyennes pondérées 42 jours vs 7 jours',
      plain: 'La CTL (42 j) représente ta charge habituelle construite sur le long terme ; l’ATL (7 j) reflète la fatigue des derniers jours.',
      interpret: 'On suit la rampe hebdomadaire plutôt que le ratio ACWR (invalidé scientifiquement). Une montée progressive est saine ; un saut brutal appelle un allègement.',
      action: 'Tu peux basculer le graphique entre la charge ressentie (sRPE, qui inclut tes autres sports) et la charge cardiaque pure (bTRIMP).'
    },
    atl_z3: {
      title: 'Charge Haute Intensité (ATL Z3)',
      subtitle: 'Minutes au-dessus de CP sur 7 jours',
      plain: 'Isole uniquement le temps passé en haute intensité (Zone 3), souvent masqué par les scores globaux classiques.',
      interpret: 'Deux semaines au même volume total peuvent avoir un coût nerveux très différent si le temps en Z3 explose.',
      action: 'Si ton ATL Z3 s’envole, le moteur de décision passe automatiquement en feu Orange avant une nouvelle séance intense.'
    },
    monotony: {
      title: 'Monotonie & Strain (Méthode de Foster)',
      subtitle: 'Variété de la charge sur 7 jours',
      plain: 'Mesure si toutes tes journées ont la même charge moyenne sans alterner jours faciles, jours clés et repos.',
      interpret: 'Une monotonie supérieure à 2,0 combinée à une grosse semaine signale un risque de stagnation ou de fatigue sournoise.',
      action: 'Un point rouge apparaît en haut du graphique de charge les jours concernés pour t’inciter à mieux polariser tes journées.'
    },
    tid_14d: {
      title: 'Distribution d’intensité (TID 14 jours)',
      subtitle: 'Répartition réelle Z1 / Z2 / Z3',
      plain: 'Indique le pourcentage de ton temps d’entraînement passé dans chacun des 3 domaines sur les deux dernières semaines.',
      interpret: 'Selon ton volume hebdomadaire, l’appli vise une répartition Pyramidale (≤ 8 h/sem) ou Polarisée (> 8 h/sem).',
      action: 'Si tes sorties extérieures ont déjà consommé tout ton budget Z3, l’appli remplace automatiquement la séance dure suivante par de l’endurance.'
    },
    chart_pd: {
      title: 'Courbe Puissance-Durée (Frais vs Fatigué)',
      subtitle: 'Mesure directe de ta durabilité',
      plain: 'Compare tes meilleures puissances réalisées en début de sortie (< 10 kJ/kg dépensés) à celles tenues après fatigue (≥ 15 kJ/kg).',
      interpret: 'Plus la zone ambre entre les deux courbes est mince, plus tu résistes à la fatigue sur les sorties longues (indice de résilience DR proche de 100 %).',
      action: 'Si ta courbe Frais dépasse le modèle théorique violet de plus de 2 %, le détecteur te propose de mettre à jour ta CP.'
    },
    chart_load: {
      title: 'Graphique Charge & Z3',
      subtitle: 'Double axe : Charge globale + Haute intensité',
      plain: 'Superpose ta construction de forme (CTL bleue), ta fatigue récente (ATL orange) et ta dose de haute intensité (pointillés rouges, axe droit).',
      interpret: 'Idéal pour vérifier que tes semaines d’allègement font bien redescendre l’ATL sous la CTL avant un nouveau cycle.',
      action: 'Utilise les sélecteurs en haut du graphique pour afficher 30, 60 ou 90 jours et changer de canal (sRPE ou bTRIMP).'
    },
    chart_lsct: {
      title: 'Tendance Mini-LSCT',
      subtitle: 'Détecteur de progression & d’overreaching',
      plain: 'Suit l’évolution de ta fréquence cardiaque et de ton ressenti pour exactement la même puissance sous-maximale semaine après semaine.',
      interpret: 'Halo vert : FC et RPE baissent ensemble (adaptation aérobie). Halo rouge : FC basse mais RPE en hausse (alerte fatigue parasympathique).',
      action: 'Deux halos verts espacés d’au moins 5 jours déclenchent automatiquement une recommandation de hausse de CP (+2 à +3 %).'
    },

    /* --- Onglet Profil & Matériel --- */
    tab_profile: {
      title: 'Profil, Matériel & Calibration',
      subtitle: 'Personnalisation du moteur physiologique',
      plain: 'Regroupe tes paramètres corporels, ton matériel disponible, tes habitudes hebdomadaires et tes seuils physiologiques.',
      interpret: 'Tu peux mettre à jour ton matériel ou relancer l’assistant de bienvenue à tout moment : l’interface s’adapte immédiatement.',
      action: 'Toutes ces données restent enregistrées uniquement dans la mémoire locale (IndexedDB) de ton appareil.'
    },
    cp_wprime: {
      title: 'Puissance Critique (CP) & Réserve W’',
      subtitle: 'Plus précis que la FTP seule',
      plain: 'CP est la puissance maximale que ton métabolisme aérobie peut stabiliser. W’ (en Joules) est ta réserve d’énergie utilisable au-dessus de CP.',
      interpret: 'Deux cyclistes à 270 W de CP peuvent avoir un W’ très différent (ex. 14 kJ vs 26 kJ) : leurs intervalles 30/30 ne doivent pas être calibrés pareil.',
      action: 'Sert de référence unique pour dimensionner tes 3 zones, tes blocs supra-seuil et ta jauge W’bal.'
    },
    lt1: {
      title: 'Premier seuil (LT1 / Endurance)',
      subtitle: 'Plafond de la Zone 1',
      plain: 'Intensité sous laquelle l’effort reste purement aérobie et répétable longtemps sans accumuler de fatigue métabolique importante.',
      interpret: 'Initialisé par défaut autour de 78 % de CP, puis affinable grâce au découplage cardiaque sur tes sorties longues.',
      action: 'Fixe le plafond de tes sorties d’endurance Z1 et déclenche les alertes de dérive cardiaque.'
    },
    kappa: {
      title: 'Coefficient de reconstitution W’ (Kappa)',
      subtitle: 'Paramètre avancé · Par défaut 1,00',
      plain: 'Ajuste la vitesse à laquelle le modèle estime que ta réserve anaérobie W’ se recharge pendant les récupérations entre intervalles.',
      interpret: 'Si tu récupères toujours plus vite que prévu par la jauge W’bal, monte légèrement (1,05–1,15). Si tu plafonnes plus tôt, descends (0,85–0,95).',
      action: 'Laisse-le à 1,00 au départ ; ajuste-le seulement après plusieurs séances d’intervalles Z3 observées.'
    },
    ols_calibration: {
      title: 'Calibration CP / W’ par régression (OLS)',
      subtitle: 'Calcul mathématique à partir de 2 à 3 efforts max',
      plain: 'Calcule ta CP et ton W’ exacts à partir d’au moins deux efforts maximaux espacés d’au moins 7 minutes (ex. un 3 min et un 12 min à bloc).',
      interpret: 'L’appli rejette automatiquement le calcul si les données ne sont pas cohérentes (R² < 0,98 ou W’ irréaliste) pour éviter des zones fausses.',
      action: 'Une fois validé, clique sur « Appliquer au profil » pour mettre à jour tes zones et archiver l’historique de progression.'
    }
  };

  /* ==========================================================================
     2. POPOVER TACTILE (Desktop intelligent / Mobile Bottom-Sheet)
     ========================================================================== */
  let backdropEl = null;
  let popoverEl = null;
  let activeTrigger = null;

  function ensurePopoverDom() {
    if (popoverEl) return;

    backdropEl = document.createElement('div');
    backdropEl.className = 'help-backdrop';
    backdropEl.addEventListener('click', closePopover);

    popoverEl = document.createElement('div');
    popoverEl.className = 'help-popover';
    popoverEl.setAttribute('role', 'dialog');
    popoverEl.setAttribute('aria-modal', 'true');

    document.body.appendChild(backdropEl);
    document.body.appendChild(popoverEl);

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        closePopover();
        closeTour();
      }
    });
    window.addEventListener('resize', () => {
      if (activeTrigger && popoverEl.classList.contains('open')) {
        positionPopover(activeTrigger);
      }
    });
  }

  function openPopover(key, triggerEl) {
    const entry = HELP_DICTIONARY[key];
    if (!entry) return;
    ensurePopoverDom();

    popoverEl.innerHTML = '';

    const head = document.createElement('div');
    head.className = 'help-pop-head';

    const titleWrap = document.createElement('div');
    const titleEl = document.createElement('div');
    titleEl.className = 'help-pop-title';
    titleEl.textContent = entry.title;
    titleWrap.appendChild(titleEl);

    if (entry.subtitle) {
      const subEl = document.createElement('div');
      subEl.className = 'help-pop-sub';
      subEl.textContent = entry.subtitle;
      titleWrap.appendChild(subEl);
    }

    const closeBtn = document.createElement('button');
    closeBtn.type = 'button';
    closeBtn.className = 'help-pop-close';
    closeBtn.setAttribute('aria-label', 'Fermer l’aide');
    closeBtn.textContent = '✕';
    closeBtn.addEventListener('click', closePopover);

    head.appendChild(titleWrap);
    head.appendChild(closeBtn);
    popoverEl.appendChild(head);

    const buildSection = (label, text, extraClass = '') => {
      const sec = document.createElement('div');
      sec.className = `help-section ${extraClass}`.trim();
      const lbl = document.createElement('div');
      lbl.className = 'help-section-label';
      lbl.textContent = label;
      const body = document.createElement('div');
      body.className = 'help-section-body';
      body.textContent = text;
      sec.appendChild(lbl);
      sec.appendChild(body);
      return sec;
    };

    popoverEl.appendChild(buildSection('En clair', entry.plain));
    popoverEl.appendChild(buildSection('Comment l’interpréter', entry.interpret));
    popoverEl.appendChild(buildSection('Ce que l’appli en fait', entry.action, 'action-box'));

    activeTrigger = triggerEl || null;
    backdropEl.classList.add('open');
    popoverEl.classList.add('open');
    positionPopover(activeTrigger);
  }

  function positionPopover(triggerEl) {
    if (!popoverEl) return;
    if (window.innerWidth <= 640 || !triggerEl) {
      popoverEl.style.left = '';
      popoverEl.style.top = '';
      return;
    }

    const rect = triggerEl.getBoundingClientRect();
    const popRect = popoverEl.getBoundingClientRect();
    const margin = 12;

    let left = rect.left + rect.width / 2 - popRect.width / 2;
    left = Math.max(margin, Math.min(window.innerWidth - popRect.width - margin, left));

    let top = rect.bottom + 10;
    if (top + popRect.height > window.innerHeight - margin) {
      top = Math.max(margin, rect.top - popRect.height - 10);
    }

    popoverEl.style.left = `${Math.round(left)}px`;
    popoverEl.style.top = `${Math.round(top)}px`;
  }

  function closePopover() {
    if (backdropEl) backdropEl.classList.remove('open');
    if (popoverEl) popoverEl.classList.remove('open');
    activeTrigger = null;
  }

  /* ==========================================================================
     3. VISITE GUIDÉE INTERACTIVE (SPOTLIGHT TOUR EN 5 ÉTAPES)
     ========================================================================== */
  const DEFAULT_TOUR_STEPS = [
    {
      tab: 'prep',
      selector: '.header-right',
      title: '1. Capteurs, écran allumé & mode d’affichage',
      body: 'Connecte ici ton home trainer ou ton cardiofréquencemètre en Bluetooth, garde l’écran allumé pendant l’effort et bascule à tout moment entre le mode Essentiel (clair) et Expert (détaillé).'
    },
    {
      tab: 'prep',
      selector: '#tour-checkin-card',
      title: '2. Ton check-in quotidien (15 secondes)',
      body: 'Avant chaque séance, ajuste tes 4 curseurs (sommeil, jambes, stress, motivation). L’appli calcule ton score de forme Rd et passe au Vert, Orange ou Rouge pour adapter ton entraînement.'
    },
    {
      tab: 'prep',
      selector: '#tour-workout-card',
      title: '3. Ta séance du jour calibrée sur mesure',
      body: 'Choisis ta séance et ton temps disponible. Chaque bloc est calculé sur tes zones personnelles, avec l’option Mini-LSCT (11 min) pour mesurer objectivement tes progrès sans test maximal.'
    },
    {
      tab: 'live',
      selector: '#tour-live-main',
      title: '4. Le Cockpit Live & l’autorégulation',
      body: 'Gros chiffres lisibles à distance, jauge de réserve anaérobie W’bal et sécurité automatique si ta cadence chute ou si ton cœur dérive. Tout fonctionne aussi avec une ceinture cardio seule ou en Simulateur.'
    },
    {
      tab: 'history',
      selector: '#tour-history-main',
      title: '5. Ton Hub de suivi 100 % local',
      body: 'Glisse tes fichiers .FIT (Garmin, Zwift, Strava) pour visualiser ta courbe de durabilité, ta charge 42j/7j et tes tendances Mini-LSCT. Touche n’importe quel bouton « ? » pour obtenir une explication rapide.'
    }
  ];

  let tourState = {
    active: false,
    steps: DEFAULT_TOUR_STEPS,
    idx: 0,
    onSwitchTab: null,
    onFinish: null
  };
  let tourBackdrop = null;
  let tourSpotlight = null;
  let tourCard = null;

  function ensureTourDom() {
    if (tourCard) return;

    tourBackdrop = document.createElement('div');
    tourBackdrop.className = 'tour-backdrop';
    tourBackdrop.addEventListener('click', closeTour);

    tourSpotlight = document.createElement('div');
    tourSpotlight.className = 'tour-spotlight';

    tourCard = document.createElement('div');
    tourCard.className = 'tour-card';
    tourCard.setAttribute('role', 'dialog');
    tourCard.setAttribute('aria-modal', 'true');

    document.body.appendChild(tourBackdrop);
    document.body.appendChild(tourSpotlight);
    document.body.appendChild(tourCard);

    window.addEventListener('resize', () => {
      if (tourState.active) renderTourStep();
    });
  }

  function startTour(options = {}) {
    closePopover();
    ensureTourDom();
    tourState = {
      active: true,
      steps: options.steps || DEFAULT_TOUR_STEPS,
      idx: 0,
      onSwitchTab: options.onSwitchTab || null,
      onFinish: options.onFinish || null
    };
    renderTourStep();
  }

  function renderTourStep() {
    if (!tourState.active) return;
    const step = tourState.steps[tourState.idx];
    if (!step) { closeTour(true); return; }

    if (step.tab && typeof tourState.onSwitchTab === 'function') {
      tourState.onSwitchTab(step.tab);
    }

    // Laisse un frame pour le rendu après changement d'onglet
    requestAnimationFrame(() => {
      const target = step.selector ? document.querySelector(step.selector) : null;
      if (target) {
        target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }

      setTimeout(() => {
        if (!tourState.active) return;
        const rect = target ? target.getBoundingClientRect() : null;
        const hasVisibleRect = rect && rect.width > 10 && rect.height > 10;

        if (hasVisibleRect) {
          tourBackdrop.classList.remove('open');
          tourSpotlight.classList.add('open');
          const pad = 6;
          tourSpotlight.style.left = `${Math.max(4, rect.left - pad)}px`;
          tourSpotlight.style.top = `${Math.max(4, rect.top - pad)}px`;
          tourSpotlight.style.width = `${Math.min(window.innerWidth - 8, rect.width + pad * 2)}px`;
          tourSpotlight.style.height = `${Math.min(window.innerHeight - 8, rect.height + pad * 2)}px`;
        } else {
          tourSpotlight.classList.remove('open');
          tourBackdrop.classList.add('open');
        }

        const total = tourState.steps.length;
        const isFirst = tourState.idx === 0;
        const isLast = tourState.idx === total - 1;

        tourCard.innerHTML = '';
        const badge = document.createElement('div');
        badge.className = 'tour-step-badge';
        badge.textContent = `Visite guidée · Étape ${tourState.idx + 1} / ${total}`;

        const h3 = document.createElement('h3');
        h3.textContent = step.title;

        const p = document.createElement('p');
        p.textContent = step.body;

        const actions = document.createElement('div');
        actions.className = 'tour-actions';

        const skipBtn = document.createElement('button');
        skipBtn.type = 'button';
        skipBtn.className = 'btn btn-ghost btn-sm';
        skipBtn.textContent = 'Passer';
        skipBtn.addEventListener('click', () => closeTour(true));

        const rightBtns = document.createElement('div');
        rightBtns.className = 'btn-group';

        if (!isFirst) {
          const prevBtn = document.createElement('button');
          prevBtn.type = 'button';
          prevBtn.className = 'btn btn-ghost btn-sm';
          prevBtn.textContent = 'Précédent';
          prevBtn.addEventListener('click', () => {
            tourState.idx--;
            renderTourStep();
          });
          rightBtns.appendChild(prevBtn);
        }

        const nextBtn = document.createElement('button');
        nextBtn.type = 'button';
        nextBtn.className = isLast ? 'btn btn-success btn-sm' : 'btn btn-primary btn-sm';
        nextBtn.textContent = isLast ? 'Terminer' : 'Suivant';
        nextBtn.addEventListener('click', () => {
          if (isLast) closeTour(true);
          else { tourState.idx++; renderTourStep(); }
        });
        rightBtns.appendChild(nextBtn);

        actions.appendChild(skipBtn);
        actions.appendChild(rightBtns);

        tourCard.appendChild(badge);
        tourCard.appendChild(h3);
        tourCard.appendChild(p);
        tourCard.appendChild(actions);
        tourCard.classList.add('open');

        // Positionnement intelligent de la carte au-dessus ou au-dessous de la cible
        const cardRect = tourCard.getBoundingClientRect();
        const margin = 12;
        if (hasVisibleRect) {
          let left = rect.left + rect.width / 2 - cardRect.width / 2;
          left = Math.max(margin, Math.min(window.innerWidth - cardRect.width - margin, left));

          let top = rect.bottom + 14;
          if (top + cardRect.height > window.innerHeight - margin) {
            top = rect.top - cardRect.height - 14;
          }
          if (top < margin) {
            top = Math.max(margin, window.innerHeight - cardRect.height - margin);
          }
          tourCard.style.left = `${Math.round(left)}px`;
          tourCard.style.top = `${Math.round(top)}px`;
        } else {
          tourCard.style.left = `${Math.round((window.innerWidth - cardRect.width) / 2)}px`;
          tourCard.style.top = `${Math.round((window.innerHeight - cardRect.height) / 2)}px`;
        }
      }, 180);
    });
  }

  function closeTour(completed = false) {
    if (!tourState.active) return;
    tourState.active = false;
    if (tourBackdrop) tourBackdrop.classList.remove('open');
    if (tourSpotlight) tourSpotlight.classList.remove('open');
    if (tourCard) tourCard.classList.remove('open');
    try { localStorage.setItem('cyclinglab_tour_done', '1'); } catch (_) {}
    if (completed && typeof tourState.onFinish === 'function') {
      tourState.onFinish();
    }
  }

  /* ==========================================================================
     4. INITIALISATION (délégation globale sur [data-help])
     ========================================================================== */
  let initialized = false;
  function init() {
    if (initialized) return;
    initialized = true;

    document.addEventListener('click', (e) => {
      const trigger = e.target.closest('[data-help]');
      if (!trigger) return;
      e.preventDefault();
      e.stopPropagation();
      const key = trigger.getAttribute('data-help');
      if (activeTrigger === trigger && popoverEl && popoverEl.classList.contains('open')) {
        closePopover();
      } else {
        openPopover(key, trigger);
      }
    });
  }

  return {
    HELP_DICTIONARY,
    init,
    openPopover,
    closePopover,
    startTour,
    closeTour
  };
});
