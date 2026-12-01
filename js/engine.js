
(function() {
  const DATA = window.HALOALKANES_DATA;
  const STORAGE_KEY = 'haloalkanes_mastery_v1';

  const defaultState = {
    activeMainTab: 'campaign', // 'campaign' | 'atlas' | 'exam' | 'blueprint'
    currentHour: 1,
    currentPhase: 'orient', // 'orient' | 'encode' | 'recall' | 'check' | 'interleave' | 'exit'
    xp: 0,
    streak: 0,
    maxStreak: 0,
    soundEnabled: true,
    timerSeconds: 300,
    timerRunning: false,
    completedPhases: {}, // e.g. 'H1-orient': true
    recallSubmitted: {}, // e.g. 'H1': true
    recallInputs: {}, // e.g. 'H1-R1': '...'
    selfCheckTicks: {}, // e.g. 'H1-R1-correct': true
    hypercorrectionCount: 0,
    answeredQuestions: {}, // e.g. 'H1-Q1': { correct: true, choice: 1 }
    weakTopics: {}, // topic -> count
    exitQuestions: {}, // 'H1': '...'
    rxStepFilter: 'all',
    rxSearch: '',
    rxActiveStep: {}, // 'RX-01': 0 (0=all, 1..5=step)
    examSubTab: 'ex81', // 'ex81' | 'ex82' | 'ex83' | 'bingo'
    ex81Answers: {}, // num -> choiceIdx
    ex82Revealed: {}, // num -> bool
    ex83Revealed: {}, // num -> bool
    bingoBoard: [], // 25 items
    bingoMarked: {}, // index -> true
    bingoCurrentClueIdx: 0,
    bingoFeedback: ''
  };

  let state = Object.assign({}, defaultState);
  let timerInterval = null;

  function loadState() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        state = Object.assign({}, defaultState, parsed);
      }
    } catch (e) {
      // fallback to in-memory state
    }
    if (!state.bingoBoard || state.bingoBoard.length !== 25) {
      initBingoBoard();
    }
  }

  function saveState() {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch (e) {
      // ignore storage quota errors in sandboxed iframes
    }
  }

  function playTone(type) {
    if (!state.soundEnabled) return;
    try {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return;
      const ctx = new Ctx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);
      const now = ctx.currentTime;
      if (type === 'success') {
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.08);
        osc.frequency.setValueAtTime(783.99, now + 0.16);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.32);
        osc.start(now);
        osc.stop(now + 0.32);
      } else if (type === 'error') {
        osc.type = 'sawtooth';
        osc.frequency.setValueAtTime(220, now);
        osc.frequency.setValueAtTime(165, now + 0.12);
        gain.gain.setValueAtTime(0.08, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.28);
        osc.start(now);
        osc.stop(now + 0.28);
      } else {
        osc.frequency.setValueAtTime(440, now);
        gain.gain.setValueAtTime(0.04, now);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.1);
        osc.start(now);
        osc.stop(now + 0.1);
      }
    } catch (e) {}
  }

  function showToast(msg, kind) {
    const el = document.getElementById('app-toast');
    if (!el) return;
    el.textContent = msg;
    el.className = 'swiss-toast ' +
      (kind === 'error' ? 'swiss-toast-err' : kind === 'amber' ? 'swiss-toast-amber' : 'swiss-toast-ok');
    el.style.opacity = '1';
    el.style.pointerEvents = 'auto';
    setTimeout(function() {
      el.style.opacity = '0';
      el.style.pointerEvents = 'none';
    }, 3200);
  }

  function formatTime(sec) {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return (m < 10 ? '0' + m : m) + ':' + (s < 10 ? '0' + s : s);
  }

  function getPhaseMinutes(phaseId) {
    const found = DATA.meta.phasesPerHour.find(function(p) { return p.id === phaseId; });
    return found ? found.minutes : 5;
  }

  function updateTimerDisplay() {
    const el = document.getElementById('phase-timer-readout');
    if (el) el.textContent = formatTime(state.timerSeconds);
    const btn = document.getElementById('phase-timer-toggle');
    if (btn) btn.textContent = state.timerRunning ? 'Pause' : 'Start';
  }

  function toggleTimer() {
    if (state.timerRunning) {
      clearInterval(timerInterval);
      timerInterval = null;
      state.timerRunning = false;
    } else {
      state.timerRunning = true;
      if (timerInterval) clearInterval(timerInterval);
      timerInterval = setInterval(function() {
        if (state.timerSeconds > 0) {
          state.timerSeconds--;
          updateTimerDisplay();
        } else {
          clearInterval(timerInterval);
          timerInterval = null;
          state.timerRunning = false;
          playTone('success');
          showToast('Phase timer complete! Ready to advance to the next study phase.', 'amber');
          updateTimerDisplay();
        }
      }, 1000);
    }
    updateTimerDisplay();
  }

  function resetTimer() {
    if (timerInterval) clearInterval(timerInterval);
    timerInterval = null;
    state.timerRunning = false;
    state.timerSeconds = getPhaseMinutes(state.currentPhase) * 60;
    updateTimerDisplay();
  }

  function computeMasteryPercent() {
    const totalPhases = 30; // 5 hours * 6 phases
    const donePhases = Object.keys(state.completedPhases).length;
    const totalQuestions = 30; // 5 hours * 6 questions
    let correctQ = 0;
    Object.keys(state.answeredQuestions).forEach(function(k) {
      if (state.answeredQuestions[k] && state.answeredQuestions[k].correct) correctQ++;
    });
    return Math.min(100, Math.round(((donePhases / totalPhases) * 50) + ((correctQ / totalQuestions) * 50)));
  }

  function escapeHtml(str) {
    return String(str || '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  // =========================================================================
  // RENDER REACTION CARD (Interactive 5-Step Reasoner — Dark Amethyst Card)
  // =========================================================================
  function renderReactionReasonerCard(rx) {
    const activeStep = state.rxActiveStep[rx.id] || 0; // 0 = show all steps
    const steps = [
      { num: 1, label: '1. Polarity (δ+/δ-)', color: 'cyan', text: rx.step1_polarity },
      { num: 2, label: '2. Who Attacks Whom', color: 'emerald', text: rx.step2_whoAttacks },
      { num: 3, label: '3. Bonds Broken & Formed', color: 'amber', text: rx.step3_bonds },
      { num: 4, label: '4. Why Condition Matters', color: 'violet', text: rx.step4_whyCondition },
      { num: 5, label: '5. 1-Line Memory Rule', color: 'rose', text: rx.memoryRule }
    ];

    let stepsHtml = '';
    steps.forEach(function(st) {
      if (activeStep === 0 || activeStep === st.num) {
        const titleColors = {
          cyan: 'text-[#C084FC]',
          emerald: 'text-[#A855F7]',
          amber: 'text-[#F5F0FA]',
          violet: 'text-[#C084FC]',
          rose: 'text-[#FFFFFF]'
        };
        stepsHtml += '<div class="swiss-rx-step step-' + st.color + '">' +
          '<div class="swiss-mono text-[11px] font-bold uppercase tracking-widest ' + titleColors[st.color] + ' mb-1">' + escapeHtml(st.label) + '</div>' +
          '<div class="text-sm text-[#F5F0FA] leading-relaxed">' + escapeHtml(st.text) + '</div>' +
        '</div>';
      }
    });

    let btnBar = '<div class="flex flex-wrap gap-1.5 my-3">' +
      '<button type="button" onclick="window.appSetRxStep(\'' + rx.id + '\', 0)" class="step-btn ' + (activeStep === 0 ? 'active' : '') + '">All 5 Steps</button>';
    steps.forEach(function(st) {
      btnBar += '<button type="button" onclick="window.appSetRxStep(\'' + rx.id + '\', ' + st.num + ')" class="step-btn ' + (activeStep === st.num ? 'active' : '') + '">' + escapeHtml(st.label) + '</button>';
    });
    btnBar += '</div>';

    return '<div class="swiss-card-dark p-4 sm:p-5 mb-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">' +
        '<div class="flex flex-wrap items-center gap-2">' +
          '<span class="badge-pill swiss-badge-violet">' + escapeHtml(rx.id) + ' • Hour ' + rx.hour + '</span>' +
          '<span class="swiss-mono text-[11px] uppercase tracking-wider text-[#B9A8D6]">' + escapeHtml(rx.category) + '</span>' +
        '</div>' +
        '<span class="badge-pill swiss-badge-dark">PDF: ' + escapeHtml(rx.pdfCite) + '</span>' +
      '</div>' +
      '<h4 class="text-base sm:text-lg font-extrabold text-[#F5F0FA] mb-1.5">' + escapeHtml(rx.title) + '</h4>' +
      '<div class="chem-eq">' + escapeHtml(rx.equation) + '</div>' +
      '<div class="grid grid-cols-1 md:grid-cols-3 gap-2.5 text-xs text-[#F5F0FA] my-3 bg-[#120B1E] p-3 rounded border border-[rgba(192,132,252,0.2)]">' +
        '<div class="min-w-0"><strong class="swiss-mono uppercase tracking-wider text-[#C084FC]">Reactants:</strong> ' + escapeHtml(rx.reactants) + '</div>' +
        '<div class="min-w-0"><strong class="swiss-mono uppercase tracking-wider text-[#C084FC]">Conditions:</strong> ' + escapeHtml(rx.conditions) + '</div>' +
        '<div class="min-w-0"><strong class="swiss-mono uppercase tracking-wider text-[#C084FC]">Products:</strong> ' + escapeHtml(rx.products) + '</div>' +
      '</div>' +
      btnBar +
      stepsHtml +
    '</div>';
  }

  // =========================================================================
  // RENDER CAMPAIGN TAB (5 HOURS x 6 PHASES)
  // =========================================================================
  function renderCampaignTab() {
    const session = DATA.sessions.find(function(s) { return s.hour === state.currentHour; }) || DATA.sessions[0];
    const phaseKey = 'H' + session.hour + '-' + state.currentPhase;
    const isPhaseDone = !!state.completedPhases[phaseKey];

    // Hour selector bar (Light Architectural Grid)
    let hourBar = '<div class="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-3">';
    DATA.sessions.forEach(function(s) {
      const active = s.hour === state.currentHour;
      let doneCount = 0;
      DATA.meta.phasesPerHour.forEach(function(p) {
        if (state.completedPhases['H' + s.hour + '-' + p.id]) doneCount++;
      });
      hourBar += '<button type="button" onclick="window.appSelectHour(' + s.hour + ')" class="swiss-hour-tile swiss-line-draw ' + (active ? 'active' : '') + '">' +
        '<div class="swiss-mono flex items-center justify-between text-[11px] font-bold uppercase tracking-wider ' + (active ? 'text-[#C084FC]' : 'text-[#4A3B63]') + '">' +
          '<span>HOUR ' + s.hour + '</span>' +
          '<span>' + doneCount + '/6 Phases</span>' +
        '</div>' +
        '<div class="text-xs sm:text-sm font-bold truncate mt-1 ' + (active ? 'text-[#F5F0FA]' : 'text-[#120B1E]') + '">' + escapeHtml(s.badgeName) + '</div>' +
      '</button>';
    });
    hourBar += '</div>';

    // 6-Phase Stepper bar
    let phaseBar = '<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-5">';
    DATA.meta.phasesPerHour.forEach(function(p) {
      const active = p.id === state.currentPhase;
      const done = !!state.completedPhases['H' + session.hour + '-' + p.id];
      phaseBar += '<button type="button" onclick="window.appSelectPhase(\'' + p.id + '\')" class="swiss-phase-tile swiss-line-draw ' +
        (active ? 'active' : done ? 'done' : '') + '">' +
        '<div class="swiss-mono flex items-center justify-between gap-1 text-[11px] font-bold uppercase tracking-wider">' +
          '<span class="truncate ' + (active ? 'text-white' : done ? 'text-[#7C3AED]' : 'text-[#120B1E]') + '">' + escapeHtml(p.name) + '</span>' +
          '<span class="px-1.5 py-0.5 rounded-full text-[10px] shrink-0 ' + (active ? 'bg-[#120B1E] text-[#F5F0FA]' : 'bg-[#ECE3F8] text-[#120B1E] border border-[#D7CBEB]') + '">' + p.minutes + 'm</span>' +
        '</div>' +
        '<div class="text-[11px] mt-1.5 line-clamp-1 ' + (active ? 'text-[#F5F0FA]/90' : 'text-[#4A3B63]') + '">' + (done ? '✓ Completed' : escapeHtml(p.desc)) + '</div>' +
      '</button>';
    });
    phaseBar += '</div>';

    // Session Header & Phase Timer Banner (Electric Violet #7C3AED Focal Band)
    const headerBanner = '<section class="swiss-band-violet p-4 sm:p-6 mb-5 flex flex-col md:flex-row md:items-center justify-between gap-4">' +
      '<div class="min-w-0">' +
        '<div class="flex flex-wrap items-center gap-2 mb-2">' +
          '<span class="badge-pill swiss-badge-on-violet">Badge: ' + escapeHtml(session.badgeName) + '</span>' +
          '<span class="badge-pill swiss-badge-on-violet">Boss: ' + escapeHtml(session.bossTitle) + '</span>' +
        '</div>' +
        '<h2 class="swiss-reveal text-xl sm:text-2xl md:text-3xl font-extrabold text-white mb-1">' + escapeHtml(session.title) + '</h2>' +
        '<p class="text-xs sm:text-sm text-[#F5F0FA]/90">' + escapeHtml(session.subtitle) + '</p>' +
      '</div>' +
      '<div class="flex flex-wrap sm:flex-nowrap items-center gap-2.5 bg-[#120B1E] border border-[rgba(192,132,252,0.3)] px-4 py-3 rounded shrink-0">' +
        '<div class="mr-1">' +
          '<div class="swiss-mono text-[10px] uppercase tracking-widest text-[#C084FC] font-bold">Phase Timer</div>' +
          '<div id="phase-timer-readout" class="swiss-mono text-2xl font-bold text-[#F5F0FA] leading-none mt-0.5">' + formatTime(state.timerSeconds) + '</div>' +
        '</div>' +
        '<button type="button" id="phase-timer-toggle" onclick="window.appToggleTimer()" class="swiss-pill swiss-pill-violet swiss-magnetic">' + (state.timerRunning ? 'Pause' : 'Start') + '</button>' +
        '<button type="button" onclick="window.appResetTimer()" class="swiss-pill swiss-pill-dark">Reset</button>' +
      '</div>' +
    '</section>';

    // Phase Body Content
    let phaseBody = '';
    if (state.currentPhase === 'orient') {
      phaseBody = renderOrientPhase(session);
    } else if (state.currentPhase === 'encode') {
      phaseBody = renderEncodePhase(session);
    } else if (state.currentPhase === 'recall') {
      phaseBody = renderRecallPhase(session);
    } else if (state.currentPhase === 'check') {
      phaseBody = renderCheckPhase(session);
    } else if (state.currentPhase === 'interleave') {
      phaseBody = renderInterleavePhase(session);
    } else if (state.currentPhase === 'exit') {
      phaseBody = renderExitPhase(session);
    }

    // Footer Phase Navigation
    const phaseOrder = ['orient', 'encode', 'recall', 'check', 'interleave', 'exit'];
    const curIdx = phaseOrder.indexOf(state.currentPhase);
    const prevPhase = curIdx > 0 ? phaseOrder[curIdx - 1] : null;
    const nextPhase = curIdx < phaseOrder.length - 1 ? phaseOrder[curIdx + 1] : null;

    const footerNav = '<div class="mt-6 pt-5 border-t border-[#D7CBEB] flex flex-col sm:flex-row sm:items-center justify-between gap-3">' +
      '<div>' +
        (prevPhase ? '<button type="button" onclick="window.appSelectPhase(\'' + prevPhase + '\')" class="swiss-pill w-full sm:w-auto">← Previous Phase</button>' : '') +
      '</div>' +
      '<div class="flex flex-col sm:flex-row flex-wrap items-stretch sm:items-center gap-2">' +
        '<button type="button" onclick="window.appMarkPhaseComplete()" class="swiss-pill swiss-magnetic ' + (isPhaseDone ? 'swiss-pill-ok' : 'swiss-pill-primary') + '">' +
          (isPhaseDone ? '✓ Phase Marked Complete (+50 XP)' : 'Mark Phase Complete (+50 XP)') +
        '</button>' +
        (nextPhase ? '<button type="button" onclick="window.appSelectPhase(\'' + nextPhase + '\')" class="swiss-pill swiss-pill-violet swiss-magnetic">Next Phase →</button>' :
          (session.hour < 5 ? '<button type="button" onclick="window.appSelectHour(' + (session.hour + 1) + ')" class="swiss-pill swiss-pill-violet swiss-magnetic">Advance to Hour ' + (session.hour + 1) + ' →</button>' : '')) +
      '</div>' +
    '</div>';

    return hourBar + phaseBar + headerBanner + phaseBody + footerNav;
  }

  function renderOrientPhase(session) {
    const o = session.orient;
    let mapHtml = '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 my-3">';
    o.conceptMapNodes.forEach(function(n) {
      mapHtml += '<div class="swiss-card-tint swiss-line-draw p-3.5">' +
        '<div class="swiss-mono text-xs font-bold uppercase tracking-wider text-[#7C3AED] mb-1.5">[' + escapeHtml(n.id) + '] ' + escapeHtml(n.label) + '</div>' +
        '<div class="text-xs sm:text-sm text-[#120B1E] leading-relaxed">' + escapeHtml(n.detail) + '</div>' +
      '</div>';
    });
    mapHtml += '</div>';

    let objHtml = '<ul class="space-y-2 text-sm text-[#F5F0FA] list-disc pl-5 leading-relaxed">';
    o.objectives.forEach(function(item) {
      objHtml += '<li>' + escapeHtml(item) + '</li>';
    });
    objHtml += '</ul>';

    let prereqHtml = '';
    o.prerequisites.forEach(function(pr) {
      prereqHtml += '<div class="swiss-card-light p-4 mb-3">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
          '<span class="swiss-display text-base font-bold text-[#120B1E]">' + escapeHtml(pr.title) + '</span>' +
          '<span class="badge-pill swiss-badge-warn">' + escapeHtml(pr.type) + '</span>' +
        '</div>' +
        '<div class="text-xs text-[#4A3B63] italic mb-1.5">PDF Statement: ' + escapeHtml(pr.pdfStatement) + '</div>' +
        '<div class="text-xs text-[#7C3AED] mb-1.5"><strong>Missing Assumption/Prerequisite:</strong> ' + escapeHtml(pr.missingContext) + '</div>' +
        '<div class="text-sm text-[#120B1E] leading-relaxed">' + escapeHtml(pr.explanation) + '</div>' +
      '</div>';
    });

    return '<div class="space-y-5">' +
      '<section class="swiss-band-light swiss-index-rail p-4 sm:p-6" data-index="01 // ORIENTATION">' +
        '<h3 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#120B1E] mb-3">Phase 1: ORIENT (5 Minutes) — Concept Map & Where We Are in the PDF</h3>' +
        '<p class="text-sm text-[#120B1E] mb-2"><strong>Exact Place in PDF:</strong> ' + escapeHtml(o.placeInPdf) + '</p>' +
        '<p class="text-sm text-[#120B1E] mb-3"><strong>Why This Subtopic Matters:</strong> ' + escapeHtml(o.whyItMatters) + '</p>' +
        '<div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3 text-xs sm:text-sm swiss-card-tint p-3.5">' +
          '<div><strong class="swiss-mono uppercase tracking-wider text-[#7C3AED]">Connection to Earlier Material:</strong> ' + escapeHtml(o.connections.earlier) + '</div>' +
          '<div><strong class="swiss-mono uppercase tracking-wider text-[#120B1E]">Connection to Later Material:</strong> ' + escapeHtml(o.connections.later) + '</div>' +
        '</div>' +
        '<h4 class="swiss-mono text-xs font-bold uppercase tracking-widest text-[#4A3B63] mt-5 mb-2">Interactive Subtopic Concept Map</h4>' +
        mapHtml +
      '</section>' +
      '<section class="swiss-band-dark swiss-index-rail p-4 sm:p-6" data-index="02 // OBJECTIVES">' +
        '<h4 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#F5F0FA] mb-3">Hour ' + session.hour + ' Learning Objectives (Strictly PDF-Grounded)</h4>' +
        objHtml +
      '</section>' +
      '<section class="swiss-band-tint swiss-index-rail p-4 sm:p-6" data-index="03 // PREREQUISITES">' +
        '<h4 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#120B1E] mb-3">Beginner Prerequisite Refresh & Labeled External Clarifications</h4>' +
        prereqHtml +
      '</section>' +
    '</div>';
  }

  function renderEncodePhase(session) {
    const enc = session.encode;
    let structHtml = '';
    enc.visualStructures.forEach(function(vs) {
      let inner = '';
      if (vs.steps) {
        inner = '<div class="space-y-2 mt-3">';
        vs.steps.forEach(function(st) {
          inner += '<div class="p-3.5 swiss-card-tint text-sm text-[#120B1E] leading-relaxed">' + escapeHtml(st) + '</div>';
        });
        inner += '</div>';
      } else if (vs.headers && vs.rows) {
        inner = '<div class="overflow-x-auto mt-3"><table class="swiss-table">' +
          '<thead><tr>';
        vs.headers.forEach(function(h) {
          inner += '<th>' + escapeHtml(h) + '</th>';
        });
        inner += '</tr></thead><tbody>';
        vs.rows.forEach(function(r) {
          inner += '<tr>';
          r.forEach(function(cell, idx) {
            inner += '<td class="' + (idx === 0 ? 'font-bold text-[#7C3AED]' : '') + '">' + escapeHtml(cell) + '</td>';
          });
          inner += '</tr>';
        });
        inner += '</tbody></table></div>';
      }
      structHtml += '<section class="swiss-band-light p-4 sm:p-6 mb-4">' +
        '<div class="flex flex-wrap items-center gap-2.5 mb-2">' +
          '<span class="badge-pill swiss-badge-violet">' + escapeHtml(vs.type) + '</span>' +
          '<h4 class="text-base sm:text-lg font-extrabold text-[#120B1E]">' + escapeHtml(vs.title) + '</h4>' +
        '</div>' +
        inner +
      '</section>';
    });

    // Reactions for this session
    let rxHtml = '';
    const sessionRxs = DATA.reactionAtlas.filter(function(r) { return session.reactionIds.indexOf(r.id) !== -1; });
    sessionRxs.forEach(function(rx) {
      rxHtml += renderReactionReasonerCard(rx);
    });

    // Misconceptions
    let miscHtml = '';
    enc.misconceptions.forEach(function(m) {
      miscHtml += '<div class="swiss-card-light p-4 mb-3 border-l-4 border-l-[#9F1239]">' +
        '<div class="text-sm font-bold text-[#9F1239] mb-1.5">❌ ' + escapeHtml(m.myth) + '</div>' +
        '<div class="text-sm text-[#0F5132] mb-1.5">✅ <strong>PDF Standard:</strong> ' + escapeHtml(m.truth) + '</div>' +
        '<div class="swiss-mono text-[11px] uppercase tracking-wider text-[#4A3B63]">Citation: ' + escapeHtml(m.cite) + '</div>' +
      '</div>';
    });

    return '<div class="space-y-5">' +
      '<section class="swiss-band-tint swiss-index-rail p-4 sm:p-5" data-index="01 // ENCODE">' +
        '<h3 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#120B1E] mb-1.5">Phase 2: ENCODE & ELABORATE (15 Minutes) — ' + escapeHtml(enc.subtopicTitle) + '</h3>' +
        '<p class="text-xs sm:text-sm text-[#4A3B63]">Step through each visual framework and click the 5 reasoning steps on every chemical reaction below to see who attacks whom, which bond breaks, and why.</p>' +
      '</section>' +
      structHtml +
      '<section class="swiss-band-dark swiss-index-rail p-4 sm:p-6" data-index="02 // REACTION ENGINE">' +
        '<h4 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#F5F0FA] mb-4">Interactive First-Principles Reaction Reasoner (Hour ' + session.hour + ' Reactions)</h4>' +
        rxHtml +
      '</section>' +
      '<section class="swiss-band-tint swiss-index-rail p-4 sm:p-6" data-index="03 // ERRATA RADAR">' +
        '<h4 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#120B1E] mb-3">Common Beginner Misconceptions & PDF Errata Radar</h4>' +
        miscHtml +
      '</section>' +
    '</div>';
  }

  function renderRecallPhase(session) {
    const rec = session.recall;
    const isSubmitted = !!state.recallSubmitted['H' + session.hour];
    let promptsHtml = '';
    rec.prompts.forEach(function(pr) {
      const val = state.recallInputs[pr.id] || '';
      promptsHtml += '<div class="swiss-card-dark p-4 sm:p-5 mb-4">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">' +
          '<span class="badge-pill swiss-badge-violet">' + escapeHtml(pr.type) + '</span>' +
          '<span class="swiss-mono text-[11px] uppercase tracking-widest text-[#C084FC]">Closed-Book Prompt</span>' +
        '</div>' +
        '<p class="text-sm sm:text-base font-bold text-[#F5F0FA] mb-3 leading-snug">' + escapeHtml(pr.question) + '</p>' +
        '<textarea id="recall-input-' + pr.id + '" oninput="window.appSaveRecallInput(\'' + pr.id + '\', this.value)" rows="3" placeholder="Type your response from memory here (no peeking at notes!)..." class="swiss-input-dark">' + escapeHtml(val) + '</textarea>' +
      '</div>';
    });

    return '<section class="swiss-band-dark swiss-index-rail p-4 sm:p-6" data-index="03 // CLOSED-BOOK">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">' +
        '<h3 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#F5F0FA]">🔒 Phase 3: CLOSED-BOOK RECALL (10 Minutes) — PDF & Explanations Hidden</h3>' +
        '<span class="badge-pill swiss-badge-err">Retrieval Practice Mode</span>' +
      '</div>' +
      '<p class="text-xs sm:text-sm text-[#B9A8D6] mb-5">' + escapeHtml(rec.instructions) + '</p>' +
      promptsHtml +
      '<div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mt-5 pt-4 border-t border-[rgba(192,132,252,0.2)]">' +
        '<span class="swiss-mono text-xs text-[#C084FC]">' + (isSubmitted ? '✓ Recall submitted! You can now compare your answers in Phase 4: Check & Correct.' : 'Submit your attempt to unlock the verbatim PDF comparison in Phase 4.') + '</span>' +
        '<button type="button" onclick="window.appSubmitRecall(' + session.hour + ')" class="swiss-pill swiss-pill-violet swiss-magnetic w-full sm:w-auto">Submit Recall & Unlock Phase 4 Check & Correct (+40 XP) →</button>' +
      '</div>' +
    '</section>';
  }

  function renderCheckPhase(session) {
    const rec = session.recall;
    const isSubmitted = !!state.recallSubmitted['H' + session.hour];

    let itemsHtml = '';
    rec.prompts.forEach(function(pr) {
      const userAns = state.recallInputs[pr.id] || '(No text entered — clicked through)';
      const c1 = !!state.selfCheckTicks[pr.id + '-correct'];
      const c2 = !!state.selfCheckTicks[pr.id + '-missing'];
      const c3 = !!state.selfCheckTicks[pr.id + '-hyper'];

      itemsHtml += '<div class="swiss-card-light p-4 sm:p-5 mb-4">' +
        '<p class="swiss-display text-base font-extrabold text-[#120B1E] mb-3">' + escapeHtml(pr.question) + '</p>' +
        '<div class="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">' +
          '<div class="p-3.5 swiss-card-tint">' +
            '<div class="swiss-mono text-[11px] font-bold text-[#4A3B63] uppercase tracking-wider mb-1.5">Your Closed-Book Response</div>' +
            '<div class="text-sm text-[#120B1E] whitespace-pre-wrap">' + escapeHtml(userAns) + '</div>' +
          '</div>' +
          '<div class="p-3.5 swiss-band-dark">' +
            '<div class="swiss-mono text-[11px] font-bold text-[#C084FC] uppercase tracking-wider mb-1.5">Verbatim PDF Standard & Logic</div>' +
            '<div class="text-sm text-[#F5F0FA] whitespace-pre-wrap">' + escapeHtml(pr.modelAnswer) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="p-3 rounded border border-[#7C3AED] bg-[#ECE3F8] text-xs sm:text-sm text-[#120B1E] mb-3.5">' +
          '<strong class="swiss-mono uppercase text-[#7C3AED]">⚡ Memory Anchor:</strong> ' + escapeHtml(pr.memoryAnchor) +
        '</div>' +
        '<div class="flex flex-wrap gap-2">' +
          '<button type="button" onclick="window.appToggleCheckTick(\'' + pr.id + '-correct\', 25)" class="swiss-pill ' + (c1 ? 'swiss-pill-ok' : '') + '">✓ Got Core Idea Right (+25 XP)</button>' +
          '<button type="button" onclick="window.appToggleCheckTick(\'' + pr.id + '-missing\', 15)" class="swiss-pill ' + (c2 ? 'swiss-pill-primary' : '') + '">🔍 Caught a Missing Detail / Reagent (+15 XP)</button>' +
          '<button type="button" onclick="window.appToggleCheckTick(\'' + pr.id + '-hyper\', 50)" class="swiss-pill ' + (c3 ? 'swiss-pill-violet' : '') + '">💡 Fixed High-Confidence Error (Hypercorrection Badge +50 XP!)</button>' +
        '</div>' +
      '</div>';
    });

    return '<section class="swiss-band-tint swiss-index-rail p-4 sm:p-6" data-index="04 // AUDIT">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">' +
        '<h3 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#120B1E]">Phase 4: CHECK & CORRECT (5 Minutes) — Hypercorrection & Memory Anchors</h3>' +
        (isSubmitted ? '<span class="badge-pill swiss-badge-ok-light">Recall Unlocked</span>' : '<span class="badge-pill swiss-badge-warn">Tip: Complete Phase 3 Recall First!</span>') +
      '</div>' +
      '<p class="text-xs sm:text-sm text-[#4A3B63] mb-4">Compare your response against the PDF standard below. Click the diagnostic buttons to log what you got right and trigger the <strong>Hypercorrection Effect</strong> on any high-confidence errors!</p>' +
      itemsHtml +
    '</section>';
  }

  function renderInterleavePhase(session) {
    const questions = session.interleave;
    let qHtml = '';

    questions.forEach(function(q, idx) {
      const ansState = state.answeredQuestions[q.id];
      const diffColors = {
        Easy: 'swiss-badge-ok-light',
        Medium: 'swiss-badge-light',
        Challenge: 'swiss-badge-warn'
      };
      const badgeClass = diffColors[q.difficulty] || 'swiss-badge-violet';

      let controlHtml = '';
      if (q.options) {
        controlHtml = '<div class="space-y-2 my-3">';
        q.options.forEach(function(opt, oIdx) {
          let btnStyle = '';
          if (ansState) {
            if (oIdx === q.correctIndex) {
              btnStyle = 'is-correct';
            } else if (ansState.choice === oIdx && !ansState.correct) {
              btnStyle = 'is-wrong';
            }
          }
          controlHtml += '<button type="button" onclick="window.appAnswerMcq(\'' + q.id + '\', ' + session.hour + ', ' + oIdx + ')" class="swiss-opt-btn ' + btnStyle + '">' +
            escapeHtml(opt) +
          '</button>';
        });
        controlHtml += '</div>';
      } else if (q.acceptedAnswers) {
        const prevVal = ansState ? (ansState.text || '') : '';
        controlHtml = '<div class="flex flex-col sm:flex-row gap-2 my-3">' +
          '<input type="text" id="blank-input-' + q.id + '" value="' + escapeHtml(prevVal) + '" placeholder="Type your answer..." class="swiss-input flex-1" />' +
          '<button type="button" onclick="window.appAnswerBlank(\'' + q.id + '\', ' + session.hour + ')" class="swiss-pill swiss-pill-violet swiss-magnetic shrink-0">Check Answer</button>' +
        '</div>';
      }

      let feedbackHtml = '';
      if (ansState) {
        feedbackHtml = '<div class="p-4 rounded border mt-3 text-xs sm:text-sm ' + (ansState.correct ? 'bg-[#E6F7EE] border-[#0F5132] text-[#0F5132]' : 'bg-[#FCE7EE] border-[#9F1239] text-[#9F1239]') + '">' +
          '<div class="swiss-mono font-bold uppercase tracking-wider mb-1.5">' + (ansState.correct ? '✓ Correct! (+30 XP)' : '✗ Not quite — let\'s fix the reasoning:') + '</div>' +
          '<div class="mb-1.5 text-[#120B1E]"><strong>Underlying PDF Principle:</strong> ' + escapeHtml(q.explanation) + '</div>' +
          '<div class="mb-1.5 text-[#4A3B63]"><strong>Why Distractors Trap Learners:</strong> ' + escapeHtml(q.distractorWhy) + '</div>' +
          '<div class="swiss-mono text-xs text-[#7C3AED] font-bold">📖 Exact PDF Location to Revisit: ' + escapeHtml(q.pdfRef) + ' (Topic: ' + escapeHtml(q.topic) + ')</div>' +
        '</div>';
      }

      qHtml += '<div class="swiss-card-light p-4 sm:p-5 mb-4">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">' +
          '<div class="flex flex-wrap items-center gap-2">' +
            '<span class="badge-pill ' + badgeClass + '">' + escapeHtml(q.difficulty) + '</span>' +
            '<span class="badge-pill swiss-badge-light">' + escapeHtml(q.format) + '</span>' +
          '</div>' +
          '<span class="swiss-mono text-[11px] uppercase tracking-widest text-[#4A3B63]">Item ' + (idx + 1) + ' of ' + questions.length + '</span>' +
        '</div>' +
        '<p class="swiss-display text-base sm:text-lg font-bold text-[#120B1E]">' + escapeHtml(q.question) + '</p>' +
        controlHtml +
        feedbackHtml +
      '</div>';
    });

    // Weak topics summary
    const weakKeys = Object.keys(state.weakTopics).filter(function(k) { return state.weakTopics[k] > 0; });
    const weakHtml = weakKeys.length > 0
      ? '<div class="p-3.5 rounded border border-[#9F1239] bg-[#FCE7EE] text-xs sm:text-sm text-[#9F1239] mb-4"><strong>Topics Flagged for Extra Review:</strong> ' + escapeHtml(weakKeys.join(', ')) + '</div>'
      : '<div class="p-3.5 rounded border border-[#0F5132] bg-[#E6F7EE] text-xs sm:text-sm text-[#0F5132] mb-4"><strong>Weak Topic Radar:</strong> Zero missed topics so far — keep your streak alive!</div>';

    return '<section class="swiss-band-tint swiss-index-rail p-4 sm:p-6" data-index="05 // INTERLEAVE">' +
      '<h3 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#120B1E] mb-1.5">Phase 5: INTERLEAVED EXERCISE (20 Minutes) — Mixed-Format Practice & Boss Challenge</h3>' +
      '<p class="text-xs sm:text-sm text-[#4A3B63] mb-4">Answer each question below for immediate diagnostic feedback grounded in the textbook.</p>' +
      weakHtml +
      qHtml +
    '</section>';
  }

  function renderExitPhase(session) {
    const ex = session.exit;
    const savedQ = state.exitQuestions['H' + session.hour] || '';

    let promptsHtml = '<div class="space-y-2 my-3">';
    ex.prompts.forEach(function(p) {
      promptsHtml += '<button type="button" onclick="window.appUseExitPrompt(' + session.hour + ', \'' + escapeHtml(p).replace(/'/g, "\\'") + '\')" class="block w-full text-left p-3 swiss-card-tint hover:bg-[#120B1E] hover:text-[#F5F0FA] transition-colors text-xs sm:text-sm font-medium text-[#120B1E]">💡 Click to insert prompt: "' + escapeHtml(p) + '"</button>';
    });
    promptsHtml += '</div>';

    let termsHtml = '<ul class="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-[#F5F0FA]">';
    ex.primer.keyTerms.forEach(function(t) {
      termsHtml += '<li>' + escapeHtml(t) + '</li>';
    });
    termsHtml += '</ul>';

    let corrHtml = '<ul class="list-disc pl-5 space-y-1.5 text-xs sm:text-sm text-[#6EE7B7]">';
    ex.primer.correctedMisconceptions.forEach(function(c) {
      corrHtml += '<li>' + escapeHtml(c) + '</li>';
    });
    corrHtml += '</ul>';

    return '<div class="space-y-5">' +
      '<section class="swiss-band-light swiss-index-rail p-4 sm:p-6" data-index="06 // EXIT TICKET">' +
        '<h3 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#120B1E] mb-1.5">Phase 6: EXIT TICKET (5 Minutes) — Synthesis Questions for Next Session</h3>' +
        '<p class="text-xs sm:text-sm text-[#4A3B63] mb-2">Write 1–2 synthesis questions below that you will answer at the start of your next study session (or click one of the starter prompts):</p>' +
        promptsHtml +
        '<textarea id="exit-ticket-input" oninput="window.appSaveExitTicket(' + session.hour + ', this.value)" rows="3" placeholder="Write your 1–2 synthesis questions here..." class="swiss-input mt-2">' + escapeHtml(savedQ) + '</textarea>' +
        '<div class="mt-3 flex justify-end">' +
          '<button type="button" onclick="window.appLockExitTicket(' + session.hour + ')" class="swiss-pill swiss-pill-violet swiss-magnetic w-full sm:w-auto">Save Exit Ticket & Unlock Badge (+50 XP)</button>' +
        '</div>' +
      '</section>' +
      '<section class="swiss-band-dark swiss-index-rail p-4 sm:p-6" data-index="07 // NEXT PRIMER">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-3">' +
          '<h4 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#F5F0FA]">📋 Auto-Generated Next Session Primer (Hour ' + session.hour + ' Summary)</h4>' +
          '<span class="badge-pill swiss-badge-violet">Study Sheet</span>' +
        '</div>' +
        '<div class="p-4 swiss-card-dark text-sm text-[#F5F0FA] mb-3.5">' +
          '<strong class="swiss-mono uppercase tracking-wider text-[#C084FC]">Today\'s Core Insight:</strong> ' + escapeHtml(ex.primer.coreInsight) +
        '</div>' +
        '<div class="grid grid-cols-1 md:grid-cols-2 gap-3.5 mb-3.5">' +
          '<div class="p-4 swiss-card-dark">' +
            '<div class="swiss-mono text-xs font-bold uppercase tracking-widest text-[#C084FC] mb-2">Key Terms & Definitions</div>' +
            termsHtml +
          '</div>' +
          '<div class="p-4 swiss-card-dark">' +
            '<div class="swiss-mono text-xs font-bold uppercase tracking-widest text-[#6EE7B7] mb-2">Corrected Misconceptions & Errata</div>' +
            corrHtml +
          '</div>' +
        '</div>' +
        '<div class="p-4 swiss-card-dark text-xs sm:text-sm text-[#F5F0FA] space-y-2">' +
          '<div><strong class="swiss-mono uppercase tracking-wider text-[#FCD34D]">📖 PDF Pages/Sections to Review:</strong> ' + escapeHtml(ex.primer.pdfPagesToReview) + '</div>' +
          '<div><strong class="swiss-mono uppercase tracking-wider text-[#C084FC]">🚀 Preview of Next Subtopic:</strong> ' + escapeHtml(ex.primer.nextSessionPreview) + '</div>' +
        '</div>' +
      '</section>' +
    '</div>';
  }

  // =========================================================================
  // RENDER TAB 2: ALL 36 REACTIONS ATLAS
  // =========================================================================
  function renderAtlasTab() {
    const filter = state.rxStepFilter;
    const query = (state.rxSearch || '').toLowerCase().trim();

    const filtered = DATA.reactionAtlas.filter(function(rx) {
      if (filter !== 'all' && String(rx.hour) !== String(filter)) return false;
      if (!query) return true;
      const hay = (rx.id + ' ' + rx.title + ' ' + rx.equation + ' ' + rx.reactants + ' ' + rx.products + ' ' + rx.memoryRule + ' ' + rx.category).toLowerCase();
      return hay.indexOf(query) !== -1;
    });

    let filterBtns = '<div class="flex flex-wrap gap-1.5">';
    [
      { id: 'all', label: 'All 36 Reactions' },
      { id: '1', label: 'Hour 1 (Intro)' },
      { id: '2', label: 'Hour 2 (Prep: Alkane/Alkene/Alcohol)' },
      { id: '3', label: 'Hour 3 (SN1/SN2, KCN/AgCN, Ether)' },
      { id: '4', label: 'Hour 4 (Saytzeff, Wurtz, Grignard)' },
      { id: '5', label: 'Hour 5 (Chloroform & Iodoform)' }
    ].forEach(function(f) {
      const active = String(state.rxStepFilter) === f.id;
      filterBtns += '<button type="button" onclick="window.appSetAtlasFilter(\'' + f.id + '\')" class="swiss-pill ' +
        (active ? 'swiss-pill-on-violet' : 'swiss-pill-ghost-violet') + '">' +
        escapeHtml(f.label) + '</button>';
    });
    filterBtns += '</div>';

    let cardsHtml = '';
    filtered.forEach(function(rx) {
      cardsHtml += renderReactionReasonerCard(rx);
    });

    return '<div class="space-y-5">' +
      '<section class="swiss-band-violet swiss-index-rail p-4 sm:p-6" data-index="02 // REACTION ATLAS">' +
        '<h2 class="swiss-reveal text-xl sm:text-2xl md:text-3xl font-extrabold text-white mb-1.5">Complete 36-Reaction First-Principles Reasoning Atlas</h2>' +
        '<p class="text-xs sm:text-sm text-[#F5F0FA]/90 mb-4">Every single chemical reaction in Unit 8 (pp. 277–299) broken down for a complete beginner: 1. Polarity (δ+/δ-), 2. Who Attacks Whom, 3. Bonds Broken & Formed, 4. Why the Condition Matters, and 5. 1-Line Memory Rule.</p>' +
        '<div class="flex flex-col sm:flex-row gap-2 mb-3.5">' +
          '<input id="atlas-search-input" type="text" value="' + escapeHtml(state.rxSearch) + '" oninput="window.appSetAtlasSearch(this.value)" placeholder="Search by reagent, product, or name (e.g. SOCl2, AgCN, Grignard, phosgene, Saytzeff)..." class="swiss-input-dark flex-1" />' +
        '</div>' +
        filterBtns +
      '</section>' +
      '<section class="swiss-band-dark p-3.5 sm:p-6">' + (cardsHtml || '<div class="p-8 text-center swiss-mono text-xs uppercase tracking-widest text-[#B9A8D6] swiss-card-dark">No reactions match your search filter.</div>') + '</section>' +
    '</div>';
  }

  // =========================================================================
  // RENDER TAB 3: TEXTBOOK EXAM (EX 8.1, 8.2, 8.3) & 5x5 BINGO ARENA
  // =========================================================================
  function initBingoBoard() {
    const items = DATA.exercises.bingo25.slice();
    state.bingoBoard = items;
    state.bingoMarked = {};
    state.bingoCurrentClueIdx = 0;
  }

  function renderExamTab() {
    const sub = state.examSubTab;
    let subNav = '<div class="flex flex-wrap gap-2 mb-5">';
    [
      { id: 'ex81', label: 'Exercise 8.1 (All 19 MCQs, pp. 300–302)' },
      { id: 'ex82', label: 'Exercise 8.2 (All 16 Short Questions, pp. 302–305)' },
      { id: 'ex83', label: 'Exercise 8.3 (4 Long Problems & 5 Conversions, pp. 305–306)' },
      { id: 'bingo', label: 'Play 5×5 Haloalkane Bingo (25 Clues, pp. 306–307)' }
    ].forEach(function(t) {
      const active = sub === t.id;
      subNav += '<button type="button" onclick="window.appSetExamSubTab(\'' + t.id + '\')" class="swiss-pill ' +
        (active ? 'swiss-pill-violet' : '') + '">' +
        escapeHtml(t.label) + '</button>';
    });
    subNav += '</div>';

    let body = '';
    if (sub === 'ex81') {
      let score = 0;
      DATA.exercises.ex8_1_mcqs.forEach(function(m) {
        if (state.ex81Answers[m.num] === m.ans) score++;
      });
      body += '<section class="swiss-band-dark p-4 sm:p-6 mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">' +
        '<div><h3 class="swiss-reveal text-lg sm:text-2xl font-extrabold text-[#F5F0FA]">Exercise 8.1: All 19 Textbook Multiple-Choice Questions</h3><p class="swiss-mono text-xs text-[#C084FC] mt-1">Textbook pp. 300–302 (PDF pp. 304–306)</p></div>' +
        '<div class="badge-pill swiss-badge-violet text-sm px-4 py-2 self-start sm:self-auto">Score: ' + score + ' / 19</div>' +
      '</section>';
      DATA.exercises.ex8_1_mcqs.forEach(function(m) {
        const chosen = state.ex81Answers[m.num];
        let opts = '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2.5 my-3">';
        m.options.forEach(function(o, oIdx) {
          let cls = '';
          if (chosen !== undefined) {
            if (oIdx === m.ans) cls = 'is-correct';
            else if (oIdx === chosen) cls = 'is-wrong';
          }
          opts += '<button type="button" onclick="window.appAnswerEx81(' + m.num + ', ' + oIdx + ')" class="swiss-opt-btn text-xs sm:text-sm ' + cls + '">' + escapeHtml(o) + '</button>';
        });
        opts += '</div>';
        const fb = chosen !== undefined
          ? '<div class="p-3.5 rounded bg-[#120B1E] border border-[rgba(192,132,252,0.3)] text-xs sm:text-sm text-[#F5F0FA] mt-2.5"><strong class="swiss-mono uppercase text-[#C084FC]">Explanation:</strong> ' + escapeHtml(m.why) + '</div>'
          : '';
        body += '<div class="swiss-band-light p-4 sm:p-5 mb-3.5">' +
          '<p class="swiss-display text-sm sm:text-base font-bold text-[#120B1E]">' + escapeHtml(m.q) + '</p>' +
          opts + fb +
        '</div>';
      });
    } else if (sub === 'ex82') {
      body += '<section class="swiss-band-dark p-4 sm:p-6 mb-5">' +
        '<h3 class="swiss-reveal text-lg sm:text-2xl font-extrabold text-[#F5F0FA]">Exercise 8.2: All 16 Textbook Short-Answer Questions</h3>' +
        '<p class="text-xs sm:text-sm text-[#B9A8D6] mt-1">Try answering mentally or on paper first, then click "Reveal Complete PDF Model Answer" to verify.</p>' +
      '</section>';
      DATA.exercises.ex8_2_short.forEach(function(item) {
        const rev = !!state.ex82Revealed[item.num];
        body += '<div class="swiss-band-light p-4 sm:p-5 mb-3.5">' +
          '<div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">' +
            '<span class="badge-pill swiss-badge-violet">' + escapeHtml(item.num) + '</span>' +
            '<button type="button" onclick="window.appToggleEx82(\'' + item.num + '\')" class="swiss-pill ' + (rev ? 'swiss-pill-primary' : '') + '">' + (rev ? 'Hide Answer' : 'Reveal Complete PDF Model Answer') + '</button>' +
          '</div>' +
          '<p class="swiss-display text-sm sm:text-base font-bold text-[#120B1E] mb-2">' + escapeHtml(item.q) + '</p>' +
          (rev ? '<div class="p-4 swiss-band-dark text-xs sm:text-sm text-[#F5F0FA] whitespace-pre-wrap mt-2.5">' + escapeHtml(item.ans) + '</div>' : '') +
        '</div>';
      });
    } else if (sub === 'ex83') {
      body += '<section class="swiss-band-dark p-4 sm:p-6 mb-5">' +
        '<h3 class="swiss-reveal text-lg sm:text-2xl font-extrabold text-[#F5F0FA]">Exercise 8.3: All 4 Comprehensive Multi-Step Problems & 5 Conversions (pp. 305–306)</h3>' +
        '<p class="text-xs sm:text-sm text-[#B9A8D6] mt-1">Step-by-step first-principles solutions for every multi-step roadmap and conversion at the end of Unit 8.</p>' +
      '</section>';
      DATA.exercises.ex8_3_long.forEach(function(item, i) {
        const key = 'L' + i;
        const rev = state.ex83Revealed[key] !== false; // shown by default or toggleable
        body += '<div class="swiss-band-light p-4 sm:p-5 mb-4">' +
          '<div class="flex flex-wrap items-center justify-between gap-2 mb-2.5">' +
            '<span class="badge-pill swiss-badge-violet">' + escapeHtml(item.num) + '</span>' +
            '<button type="button" onclick="window.appToggleEx83(\'' + key + '\')" class="swiss-pill ' + (rev ? 'swiss-pill-primary' : '') + '">' + (rev ? 'Collapse Solution' : 'Expand Step-by-Step Solution') + '</button>' +
          '</div>' +
          '<p class="swiss-display text-sm sm:text-base font-bold text-[#120B1E] mb-3">' + escapeHtml(item.q) + '</p>' +
          (rev ? '<div class="p-4 swiss-band-dark text-xs sm:text-sm text-[#F5F0FA] whitespace-pre-wrap swiss-mono leading-relaxed overflow-x-auto">' + escapeHtml(item.ans) + '</div>' : '') +
        '</div>';
      });
    } else if (sub === 'bingo') {
      const clues = DATA.exercises.bingo25;
      const curClue = clues[state.bingoCurrentClueIdx] || clues[0];
      const markedCount = Object.keys(state.bingoMarked).length;

      let gridHtml = '<div class="grid grid-cols-5 gap-1.5 sm:gap-2 my-4">';
      state.bingoBoard.forEach(function(cell, idx) {
        const isMarked = !!state.bingoMarked[idx];
        gridHtml += '<button type="button" onclick="window.appClickBingoCell(' + idx + ')" class="bingo-cell ' +
          (isMarked ? 'marked' : '') + '">' +
          escapeHtml(cell.term) +
        '</button>';
      });
      gridHtml += '</div>';

      body += '<section class="swiss-band-tint p-3.5 sm:p-6">' +
        '<div class="flex flex-wrap items-center justify-between gap-3 mb-4">' +
          '<div><h3 class="swiss-reveal text-lg sm:text-2xl font-extrabold text-[#120B1E]">5×5 Haloalkane Bingo Arena (Textbook pp. 306–307)</h3><p class="text-xs sm:text-sm text-[#4A3B63] mt-0.5">Read the active textbook clue below and tap the matching term on the 5×5 board!</p></div>' +
          '<div class="flex flex-wrap items-center gap-2">' +
            '<span class="badge-pill swiss-badge-violet">Matched: ' + markedCount + ' / 25</span>' +
            '<button type="button" onclick="window.appShuffleBingo()" class="swiss-pill swiss-pill-primary">Reset / Shuffle Board</button>' +
          '</div>' +
        '</div>' +
        '<div class="swiss-band-violet p-4 sm:p-5 mb-4">' +
          '<div class="flex flex-wrap items-center justify-between gap-2 swiss-mono text-xs text-[#F5F0FA] font-bold mb-2">' +
            '<span>ACTIVE CLUE (' + (state.bingoCurrentClueIdx + 1) + ' of 25)</span>' +
            '<div class="flex gap-1.5">' +
              '<button type="button" onclick="window.appStepBingoClue(-1)" class="swiss-pill swiss-pill-ghost-violet py-1 px-3 text-[11px]">← Prev Clue</button>' +
              '<button type="button" onclick="window.appStepBingoClue(1)" class="swiss-pill swiss-pill-ghost-violet py-1 px-3 text-[11px]">Next Clue →</button>' +
            '</div>' +
          '</div>' +
          '<p class="swiss-display text-base sm:text-lg font-extrabold text-white">' + escapeHtml(curClue.clue) + '</p>' +
          (state.bingoFeedback ? '<div class="mt-2.5 swiss-mono text-xs font-bold px-3 py-1.5 rounded bg-[#120B1E] text-[#F5F0FA] inline-block">' + escapeHtml(state.bingoFeedback) + '</div>' : '') +
        '</div>' +
        gridHtml +
      '</section>';
    }

    return subNav + body;
  }

  // =========================================================================
  // RENDER TAB 4: BLUEPRINT, FUNDAMENTALS FIRST & ERRATA AUDIT
  // =========================================================================
  function renderBlueprintTab() {
    let fundHtml = '';
    DATA.fundamentalsFirst.forEach(function(f) {
      fundHtml += '<div class="swiss-card-light swiss-line-draw p-4 sm:p-5 mb-3.5">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
          '<span class="swiss-display text-base font-extrabold text-[#120B1E]">' + escapeHtml(f.term) + ' <code class="text-[#7C3AED] text-sm">(' + escapeHtml(f.symbol) + ')</code></span>' +
          '<span class="badge-pill swiss-badge-light">' + escapeHtml(f.sourceType) + ' • ' + escapeHtml(f.pdfCite) + '</span>' +
        '</div>' +
        '<div class="text-xs text-[#4A3B63] italic mb-1.5">PDF Quote: ' + escapeHtml(f.pdfQuote) + '</div>' +
        '<div class="text-xs text-[#7C3AED] mb-1.5"><strong>Unstated Assumption / Context:</strong> ' + escapeHtml(f.missingAssumption) + '</div>' +
        '<div class="text-sm text-[#120B1E] mb-1.5 leading-relaxed">' + escapeHtml(f.plainExplanation) + '</div>' +
        '<div class="text-xs sm:text-sm text-[#4A3B63]"><strong class="text-[#120B1E]">Why It Matters:</strong> ' + escapeHtml(f.whyItMatters) + '</div>' +
      '</div>';
    });

    let errHtml = '';
    DATA.textbookErrata.forEach(function(e) {
      errHtml += '<div class="swiss-card-dark p-4 sm:p-5 mb-3.5">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
          '<span class="badge-pill swiss-badge-err">' + escapeHtml(e.id) + '</span>' +
          '<span class="swiss-mono text-xs font-bold uppercase tracking-wider text-[#C084FC]">' + escapeHtml(e.page) + '</span>' +
        '</div>' +
        '<div class="text-xs sm:text-sm text-[#FDA4AF] mb-1.5"><strong>Printed in PDF:</strong> ' + escapeHtml(e.printed) + '</div>' +
        '<div class="text-xs sm:text-sm text-[#FCD34D] mb-1.5"><strong>Technical Issue:</strong> ' + escapeHtml(e.issue) + '</div>' +
        '<div class="text-xs sm:text-sm text-[#6EE7B7]"><strong>Exam Resolution:</strong> ' + escapeHtml(e.resolution) + '</div>' +
      '</div>';
    });

    return '<div class="space-y-5">' +
      '<section class="swiss-band-violet swiss-index-rail p-4 sm:p-6" data-index="04 // AUDIT">' +
        '<h2 class="swiss-reveal text-xl sm:text-2xl md:text-3xl font-extrabold text-white mb-1.5">8-Part Blueprint, Fundamentals Briefing & Source-Integrity Audit</h2>' +
        '<p class="text-xs sm:text-sm text-[#F5F0FA]/90 mb-4">Primary Source: ' + escapeHtml(DATA.meta.sourcePdf) + '</p>' +
        '<div class="flex flex-wrap gap-2">' +
          '<button type="button" onclick="window.appResetAllProgress()" class="swiss-pill swiss-pill-on-violet swiss-magnetic">Reset Saved Progress</button>' +
        '</div>' +
      '</section>' +
      '<section class="swiss-band-tint swiss-index-rail p-4 sm:p-6" data-index="01 // FUNDAMENTALS">' +
        '<h3 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#120B1E] mb-3.5">Fundamentals First Briefing (Zero-Jargon Beginner Definitions & Labeled Clarifications)</h3>' +
        fundHtml +
      '</section>' +
      '<section class="swiss-band-dark swiss-index-rail p-4 sm:p-6" data-index="02 // ERRATA LOG">' +
        '<h3 class="swiss-reveal text-lg sm:text-xl font-extrabold text-[#F5F0FA] mb-3.5">Source-Integrity Audit: All 8 Flagged Textbook Typos in Unit 8 (pp. 277–307)</h3>' +
        errHtml +
      '</section>' +
    '</div>';
  }

  // =========================================================================
  // MAIN RENDER LOOP
  // =========================================================================
  function renderApp() {
    const root = document.getElementById('app-root');
    if (!root) return;

    // Preserve atlas search input focus across reactive renders
    const activeEl = document.activeElement;
    const preserveAtlasFocus = activeEl && activeEl.id === 'atlas-search-input';
    const selStart = preserveAtlasFocus ? activeEl.selectionStart : null;
    const selEnd = preserveAtlasFocus ? activeEl.selectionEnd : null;

    const mastery = computeMasteryPercent();
    const navTabs = [
      { id: 'campaign', label: '1. 5-Hour Study Campaign' },
      { id: 'atlas', label: '2. 36-Reaction Reasoner Atlas' },
      { id: 'exam', label: '3. Textbook Exam & 5×5 Bingo' },
      { id: 'blueprint', label: '4. Fundamentals & Errata Audit' }
    ];

    let navHtml = '<nav class="swiss-nav-scroll mt-3" aria-label="Main navigation">';
    navTabs.forEach(function(t) {
      const active = state.activeMainTab === t.id;
      navHtml += '<button type="button" onclick="window.appSetMainTab(\'' + t.id + '\')" class="swiss-pill ' +
        (active ? 'active' : '') + '">' +
        escapeHtml(t.label) + '</button>';
    });
    navHtml += '</nav>';

    let mainBody = '';
    if (state.activeMainTab === 'campaign') mainBody = renderCampaignTab();
    else if (state.activeMainTab === 'atlas') mainBody = renderAtlasTab();
    else if (state.activeMainTab === 'exam') mainBody = renderExamTab();
    else mainBody = renderBlueprintTab();

    root.innerHTML =
      '<header class="swiss-header px-3 sm:px-6 py-3">' +
        '<div class="max-w-6xl mx-auto">' +
          '<div class="flex flex-col lg:flex-row lg:items-center justify-between gap-2.5">' +
            '<div class="flex items-center gap-3 min-w-0">' +
              '<div class="swiss-brand-mark">R–X</div>' +
              '<div class="min-w-0">' +
                '<h1 class="text-base sm:text-lg md:text-xl font-extrabold text-[#120B1E] leading-tight truncate">Haloalkanes Molecular Mastery Lab</h1>' +
                '<div class="swiss-mono text-[10px] sm:text-[11px] uppercase tracking-wider text-[#4A3B63] truncate">Grade 12 Chemistry • Unit 8 (pp. 277–307) • Beginner First-Principles Edition</div>' +
              '</div>' +
            '</div>' +
            '<div class="swiss-telemetry-row">' +
              '<div class="swiss-telemetry-chip accent">⚡ ' + state.xp + ' XP</div>' +
              '<div class="swiss-telemetry-chip">🔥 Streak: ' + state.streak + '</div>' +
              '<div class="swiss-telemetry-chip">📊 Mastery: ' + mastery + '%</div>' +
              '<div class="swiss-telemetry-chip">💡 Hypercorrections: ' + state.hypercorrectionCount + '</div>' +
              '<button type="button" onclick="window.appToggleSound()" class="swiss-pill py-1 px-3 text-[11px]">' + (state.soundEnabled ? '🔊 Sound On' : '🔇 Muted') + '</button>' +
            '</div>' +
          '</div>' +
          navHtml +
        '</div>' +
      '</header>' +
      '<main class="swiss-main max-w-6xl mx-auto px-3 sm:px-6 py-5 sm:py-7">' +
        mainBody +
      '</main>';

    if (preserveAtlasFocus) {
      const nextInput = document.getElementById('atlas-search-input');
      if (nextInput) {
        nextInput.focus();
        try {
          if (selStart !== null && selEnd !== null) nextInput.setSelectionRange(selStart, selEnd);
        } catch (e) {}
      }
    }

    bindMagneticButtons();
    updateLeadingThread();
  }

  // =========================================================================
  // SWISS MOTION & MICRO-INTERACTIONS (THREAD SVG, CROSSHAIR, 101 TRAIL, MAGNETIC)
  // =========================================================================
  const isFinePointer = typeof window.matchMedia === 'function' && window.matchMedia('(hover: hover) and (pointer: fine)').matches;
  let trailEnabled = isFinePointer;
  let threadLength = 0;

  function updateLeadingThread() {
    const path = document.getElementById('swiss-thread-path');
    const scrollHud = document.getElementById('swiss-hud-scroll');
    const docHeight = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
    const progress = Math.min(1, Math.max(0, window.scrollY / docHeight));

    if (path) {
      if (!threadLength) {
        try {
          threadLength = path.getTotalLength();
          path.style.strokeDasharray = String(threadLength);
        } catch (e) {
          threadLength = 3200;
        }
      }
      const visibleFraction = 0.12 + progress * 0.88;
      path.style.strokeDashoffset = String(threadLength * (1 - visibleFraction));
    }

    if (scrollHud) {
      const pct = Math.round(progress * 100);
      scrollHud.textContent = (pct < 10 ? '0' + pct : String(pct)) + '%';
    }
  }

  function bindMagneticButtons() {
    if (!isFinePointer) return;
    const btns = document.querySelectorAll('.swiss-magnetic');
    btns.forEach(function(btn) {
      if (btn.dataset.magneticBound) return;
      btn.dataset.magneticBound = '1';
      btn.addEventListener('mousemove', function(e) {
        const rect = btn.getBoundingClientRect();
        const dx = (e.clientX - (rect.left + rect.width / 2)) * 0.16;
        const dy = (e.clientY - (rect.top + rect.height / 2)) * 0.22;
        btn.style.transform = 'translate3d(' + dx.toFixed(1) + 'px, ' + dy.toFixed(1) + 'px, 0)';
      });
      btn.addEventListener('mouseleave', function() {
        btn.style.transform = '';
      });
    });
  }

  function initSwissMicroInteractions() {
    // 1. Scroll-triggered leading thread SVG
    updateLeadingThread();
    window.addEventListener('scroll', updateLeadingThread, { passive: true });
    window.addEventListener('resize', updateLeadingThread, { passive: true });

    // 2. Corner HUD toggle for '101' monospace trail
    const hudBtn = document.getElementById('swiss-trail-toggle');
    function syncHudBtn() {
      if (!hudBtn) return;
      hudBtn.setAttribute('aria-pressed', trailEnabled ? 'true' : 'false');
      hudBtn.textContent = trailEnabled ? '101: ON' : '101: OFF';
    }
    syncHudBtn();
    if (hudBtn) {
      hudBtn.addEventListener('click', function() {
        trailEnabled = !trailEnabled;
        syncHudBtn();
      });
    }

    if (!isFinePointer) return;

    // 3. mix-blend-mode: difference crosshair cursor
    const cursorEl = document.getElementById('swiss-cursor');
    const trailLayer = document.getElementById('swiss-trail-layer');
    let mouseX = -100;
    let mouseY = -100;
    let curX = -100;
    let curY = -100;
    let lastTrailX = -999;
    let lastTrailY = -999;
    let glyphCounter = 0;

    if (cursorEl) {
      document.body.classList.add('swiss-cursor-active');
      document.addEventListener('mousemove', function(e) {
        mouseX = e.clientX;
        mouseY = e.clientY;
        cursorEl.classList.add('visible');

        const target = e.target;
        const interactive = target && target.closest ? target.closest('button, a, input, textarea, [role="button"]') : null;
        cursorEl.classList.toggle('is-hovering', !!interactive);

        // 4. Spawn '101' monospace trail glyphs on pointer movement
        if (trailEnabled && trailLayer) {
          const dist = Math.hypot(mouseX - lastTrailX, mouseY - lastTrailY);
          if (dist >= 28) {
            lastTrailX = mouseX;
            lastTrailY = mouseY;
            const span = document.createElement('span');
            const seq = ['1', '0', '1'];
            span.textContent = seq[glyphCounter % seq.length];
            span.className = 'swiss-trail-glyph' + (glyphCounter % 2 === 1 ? ' alt' : '');
            span.style.left = mouseX + 'px';
            span.style.top = mouseY + 'px';
            trailLayer.appendChild(span);
            glyphCounter++;
            setTimeout(function() {
              if (span.parentNode) span.parentNode.removeChild(span);
            }, 660);
          }
        }
      }, { passive: true });

      document.addEventListener('mouseleave', function() {
        cursorEl.classList.remove('visible');
      });

      function animateCursor() {
        curX += (mouseX - curX) * 0.28;
        curY += (mouseY - curY) * 0.28;
        cursorEl.style.transform = 'translate3d(' + (curX - 14).toFixed(1) + 'px, ' + (curY - 14).toFixed(1) + 'px, 0)';
        window.requestAnimationFrame(animateCursor);
      }
      window.requestAnimationFrame(animateCursor);
    }
  }

  // =========================================================================
  // GLOBAL EVENT HANDLERS
  // =========================================================================
  window.appSetMainTab = function(tabId) {
    state.activeMainTab = tabId;
    saveState();
    renderApp();
    window.scrollTo(0, 0);
  };

  window.appSelectHour = function(hr) {
    state.currentHour = hr;
    state.currentPhase = 'orient';
    resetTimer();
    saveState();
    renderApp();
    window.scrollTo(0, 0);
  };

  window.appSelectPhase = function(phaseId) {
    state.currentPhase = phaseId;
    resetTimer();
    saveState();
    renderApp();
    window.scrollTo(0, 0);
  };

  window.appToggleTimer = toggleTimer;
  window.appResetTimer = resetTimer;

  window.appToggleSound = function() {
    state.soundEnabled = !state.soundEnabled;
    saveState();
    renderApp();
  };

  window.appSetRxStep = function(rxId, stepNum) {
    state.rxActiveStep[rxId] = stepNum;
    playTone('click');
    saveState();
    renderApp();
  };

  window.appMarkPhaseComplete = function() {
    const key = 'H' + state.currentHour + '-' + state.currentPhase;
    if (!state.completedPhases[key]) {
      state.completedPhases[key] = true;
      state.xp += 50;
      playTone('success');
      showToast('Phase completed! +50 XP awarded.', 'success');
      saveState();
      renderApp();
    } else {
      showToast('This phase is already marked complete.', 'amber');
    }
  };

  window.appSaveRecallInput = function(promptId, val) {
    state.recallInputs[promptId] = val;
    saveState();
  };

  window.appSubmitRecall = function(hr) {
    const key = 'H' + hr;
    if (!state.recallSubmitted[key]) {
      state.recallSubmitted[key] = true;
      state.xp += 40;
    }
    state.completedPhases['H' + hr + '-recall'] = true;
    state.currentPhase = 'check';
    resetTimer();
    playTone('success');
    showToast('Recall logged! Compare your responses with the verbatim PDF standard.', 'success');
    saveState();
    renderApp();
    window.scrollTo(0, 0);
  };

  window.appToggleCheckTick = function(tickKey, xpReward) {
    if (!state.selfCheckTicks[tickKey]) {
      state.selfCheckTicks[tickKey] = true;
      state.xp += xpReward;
      if (tickKey.indexOf('-hyper') !== -1) {
        state.hypercorrectionCount += 1;
        showToast('Hypercorrection Badge earned! High-confidence errors corrected are remembered best (+50 XP).', 'amber');
      } else {
        showToast('Self-check logged! +' + xpReward + ' XP', 'success');
      }
      playTone('success');
    } else {
      delete state.selfCheckTicks[tickKey];
    }
    saveState();
    renderApp();
  };

  window.appAnswerMcq = function(qId, hr, choiceIdx) {
    const session = DATA.sessions.find(function(s) { return s.hour === hr; });
    if (!session) return;
    const q = session.interleave.find(function(item) { return item.id === qId; });
    if (!q) return;

    const isCorrect = choiceIdx === q.correctIndex;
    const prev = state.answeredQuestions[qId];
    state.answeredQuestions[qId] = { correct: isCorrect, choice: choiceIdx };

    if (isCorrect) {
      if (!prev || !prev.correct) {
        state.xp += 30;
        state.streak += 1;
        if (state.streak > state.maxStreak) state.maxStreak = state.streak;
      }
      if (state.weakTopics[q.topic]) delete state.weakTopics[q.topic];
      playTone('success');
    } else {
      state.streak = 0;
      state.weakTopics[q.topic] = (state.weakTopics[q.topic] || 0) + 1;
      playTone('error');
    }
    saveState();
    renderApp();
  };

  window.appAnswerBlank = function(qId, hr) {
    const session = DATA.sessions.find(function(s) { return s.hour === hr; });
    if (!session) return;
    const q = session.interleave.find(function(item) { return item.id === qId; });
    if (!q) return;
    const inputEl = document.getElementById('blank-input-' + qId);
    const raw = inputEl ? inputEl.value.trim() : '';
    const norm = raw.toLowerCase();
    const isCorrect = q.acceptedAnswers.some(function(a) { return a.toLowerCase() === norm; });

    state.answeredQuestions[qId] = { correct: isCorrect, text: raw };
    if (isCorrect) {
      state.xp += 30;
      state.streak += 1;
      if (state.weakTopics[q.topic]) delete state.weakTopics[q.topic];
      playTone('success');
    } else {
      state.streak = 0;
      state.weakTopics[q.topic] = (state.weakTopics[q.topic] || 0) + 1;
      playTone('error');
    }
    saveState();
    renderApp();
  };

  window.appUseExitPrompt = function(hr, text) {
    const cur = state.exitQuestions['H' + hr] || '';
    state.exitQuestions['H' + hr] = cur ? (cur + '\n• ' + text) : ('• ' + text);
    saveState();
    renderApp();
  };

  window.appSaveExitTicket = function(hr, val) {
    state.exitQuestions['H' + hr] = val;
    saveState();
  };

  window.appLockExitTicket = function(hr) {
    state.completedPhases['H' + hr + '-exit'] = true;
    state.xp += 50;
    playTone('success');
    showToast('Hour ' + hr + ' Exit Ticket saved & Next Session Primer ready! (+50 XP)', 'success');
    saveState();
    renderApp();
  };

  window.appSetAtlasFilter = function(f) {
    state.rxStepFilter = f;
    saveState();
    renderApp();
  };

  window.appSetAtlasSearch = function(val) {
    state.rxSearch = val;
    saveState();
    renderApp();
  };

  window.appSetExamSubTab = function(sub) {
    state.examSubTab = sub;
    saveState();
    renderApp();
  };

  window.appAnswerEx81 = function(num, choiceIdx) {
    const q = DATA.exercises.ex8_1_mcqs.find(function(m) { return m.num === num; });
    state.ex81Answers[num] = choiceIdx;
    if (q && choiceIdx === q.ans) {
      state.xp += 15;
      playTone('success');
    } else {
      playTone('error');
    }
    saveState();
    renderApp();
  };

  window.appToggleEx82 = function(num) {
    state.ex82Revealed[num] = !state.ex82Revealed[num];
    saveState();
    renderApp();
  };

  window.appToggleEx83 = function(key) {
    state.ex83Revealed[key] = state.ex83Revealed[key] === false ? true : false;
    saveState();
    renderApp();
  };

  window.appStepBingoClue = function(delta) {
    const len = DATA.exercises.bingo25.length;
    state.bingoCurrentClueIdx = (state.bingoCurrentClueIdx + delta + len) % len;
    state.bingoFeedback = '';
    saveState();
    renderApp();
  };

  window.appClickBingoCell = function(idx) {
    const cell = state.bingoBoard[idx];
    const curClue = DATA.exercises.bingo25[state.bingoCurrentClueIdx];
    if (!cell || !curClue) return;
    if (cell.num === curClue.num) {
      state.bingoMarked[idx] = true;
      state.xp += 20;
      state.bingoFeedback = '✓ Match! "' + cell.term + '" answers Clue #' + curClue.num + ' (+20 XP)';
      playTone('success');
      if (state.bingoCurrentClueIdx < DATA.exercises.bingo25.length - 1) {
        state.bingoCurrentClueIdx += 1;
      }
    } else {
      state.bingoFeedback = '✗ Not that square! Read Clue #' + curClue.num + ' carefully and try again.';
      playTone('error');
    }
    saveState();
    renderApp();
  };

  window.appShuffleBingo = function() {
    const copy = DATA.exercises.bingo25.slice();
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = copy[i];
      copy[i] = copy[j];
      copy[j] = tmp;
    }
    state.bingoBoard = copy;
    state.bingoMarked = {};
    state.bingoCurrentClueIdx = 0;
    state.bingoFeedback = 'Board shuffled! Match Clue #1 to start.';
    saveState();
    renderApp();
  };

  window.appResetAllProgress = function() {
    state = Object.assign({}, defaultState);
    initBingoBoard();
    saveState();
    renderApp();
    showToast('Progress reset to clean beginner state.', 'amber');
  };

  window.addEventListener('DOMContentLoaded', function() {
    loadState();
    resetTimer();
    renderApp();
    initSwissMicroInteractions();
  });
})();
