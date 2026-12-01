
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
    el.className = 'fixed bottom-4 right-4 z-50 px-4 py-3 rounded-xl shadow-2xl text-sm font-semibold transition-all duration-200 ' +
      (kind === 'error' ? 'bg-rose-600 text-white' : kind === 'amber' ? 'bg-amber-500 text-slate-950' : 'bg-emerald-600 text-white');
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
  // RENDER REACTION CARD (Interactive 5-Step Reasoner)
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
        const borderColors = {
          cyan: 'border-cyan-500/40 bg-cyan-950/25',
          emerald: 'border-emerald-500/40 bg-emerald-950/25',
          amber: 'border-amber-500/40 bg-amber-950/25',
          violet: 'border-violet-500/40 bg-violet-950/25',
          rose: 'border-rose-500/40 bg-rose-950/25'
        };
        const titleColors = {
          cyan: 'text-cyan-300',
          emerald: 'text-emerald-300',
          amber: 'text-amber-300',
          violet: 'text-violet-300',
          rose: 'text-rose-300'
        };
        stepsHtml += '<div class="p-3 rounded-lg border ' + borderColors[st.color] + ' mb-2">' +
          '<div class="text-xs font-bold uppercase tracking-wider ' + titleColors[st.color] + ' mb-1">' + escapeHtml(st.label) + '</div>' +
          '<div class="text-sm text-slate-100">' + escapeHtml(st.text) + '</div>' +
        '</div>';
      }
    });

    let btnBar = '<div class="flex flex-wrap gap-1.5 my-3">' +
      '<button type="button" onclick="window.appSetRxStep(\'' + rx.id + '\', 0)" class="step-btn px-2.5 py-1 rounded text-xs font-semibold border border-slate-600 bg-slate-800 text-slate-200 ' + (activeStep === 0 ? 'active' : '') + '">All 5 Steps</button>';
    steps.forEach(function(st) {
      btnBar += '<button type="button" onclick="window.appSetRxStep(\'' + rx.id + '\', ' + st.num + ')" class="step-btn px-2.5 py-1 rounded text-xs font-semibold border border-slate-600 bg-slate-800 text-slate-200 ' + (activeStep === st.num ? 'active' : '') + '">' + escapeHtml(st.label) + '</button>';
    });
    btnBar += '</div>';

    return '<div class="bg-slate-900/90 border border-slate-700 rounded-xl p-4 mb-4 shadow-lg">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
        '<div class="flex items-center gap-2">' +
          '<span class="px-2.5 py-0.5 rounded-md bg-emerald-500/20 border border-emerald-500/40 text-emerald-300 text-xs font-bold">' + escapeHtml(rx.id) + ' • Hour ' + rx.hour + '</span>' +
          '<span class="text-xs text-slate-400">' + escapeHtml(rx.category) + '</span>' +
        '</div>' +
        '<span class="text-xs font-medium text-cyan-300 bg-cyan-950/60 px-2.5 py-0.5 rounded border border-cyan-700/50">PDF: ' + escapeHtml(rx.pdfCite) + '</span>' +
      '</div>' +
      '<h4 class="text-base font-bold text-white mb-1">' + escapeHtml(rx.title) + '</h4>' +
      '<div class="chem-eq">' + escapeHtml(rx.equation) + '</div>' +
      '<div class="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs text-slate-300 my-2 bg-slate-800/60 p-2.5 rounded-lg border border-slate-700/60">' +
        '<div><strong class="text-slate-400">Reactants:</strong> ' + escapeHtml(rx.reactants) + '</div>' +
        '<div><strong class="text-slate-400">Conditions:</strong> ' + escapeHtml(rx.conditions) + '</div>' +
        '<div><strong class="text-slate-400">Products:</strong> ' + escapeHtml(rx.products) + '</div>' +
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

    // Hour selector bar
    let hourBar = '<div class="grid grid-cols-2 sm:grid-cols-5 gap-2 mb-4">';
    DATA.sessions.forEach(function(s) {
      const active = s.hour === state.currentHour;
      let doneCount = 0;
      DATA.meta.phasesPerHour.forEach(function(p) {
        if (state.completedPhases['H' + s.hour + '-' + p.id]) doneCount++;
      });
      hourBar += '<button type="button" onclick="window.appSelectHour(' + s.hour + ')" class="p-2.5 rounded-xl border text-left transition-all ' +
        (active ? 'bg-emerald-950/70 border-emerald-400 shadow-md' : 'bg-slate-900/70 border-slate-700 hover:border-slate-500') + '">' +
        '<div class="flex items-center justify-between text-xs font-bold ' + (active ? 'text-emerald-300' : 'text-slate-400') + '">' +
          '<span>HOUR ' + s.hour + '</span>' +
          '<span>' + doneCount + '/6 Phases</span>' +
        '</div>' +
        '<div class="text-xs font-semibold text-white truncate mt-0.5">' + escapeHtml(s.badgeName) + '</div>' +
      '</button>';
    });
    hourBar += '</div>';

    // 6-Phase Stepper bar
    let phaseBar = '<div class="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2 mb-5">';
    DATA.meta.phasesPerHour.forEach(function(p) {
      const active = p.id === state.currentPhase;
      const done = !!state.completedPhases['H' + session.hour + '-' + p.id];
      phaseBar += '<button type="button" onclick="window.appSelectPhase(\'' + p.id + '\')" class="p-2.5 rounded-xl border text-left transition-all ' +
        (active ? 'bg-cyan-950/80 border-cyan-400 ring-1 ring-cyan-400/50' : done ? 'bg-emerald-950/30 border-emerald-700/60' : 'bg-slate-900/60 border-slate-800 hover:border-slate-600') + '">' +
        '<div class="flex items-center justify-between text-xs font-bold">' +
          '<span class="' + (active ? 'text-cyan-300' : done ? 'text-emerald-400' : 'text-slate-400') + '">' + escapeHtml(p.name) + '</span>' +
          '<span class="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[11px]">' + p.minutes + 'm</span>' +
        '</div>' +
        '<div class="text-[11px] text-slate-400 mt-1 line-clamp-1">' + (done ? '✓ Completed' : escapeHtml(p.desc)) + '</div>' +
      '</button>';
    });
    phaseBar += '</div>';

    // Session Header & Phase Timer Banner
    const headerBanner = '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4 mb-5 flex flex-col md:flex-row md:items-center justify-between gap-4">' +
      '<div>' +
        '<div class="flex flex-wrap items-center gap-2 mb-1">' +
          '<span class="badge-pill bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">Badge: ' + escapeHtml(session.badgeName) + '</span>' +
          '<span class="badge-pill bg-amber-500/20 text-amber-300 border border-amber-500/40">Boss: ' + escapeHtml(session.bossTitle) + '</span>' +
        '</div>' +
        '<h2 class="text-lg sm:text-xl font-extrabold text-white">' + escapeHtml(session.title) + '</h2>' +
        '<p class="text-xs sm:text-sm text-slate-400">' + escapeHtml(session.subtitle) + '</p>' +
      '</div>' +
      '<div class="flex items-center gap-2 bg-slate-950/90 border border-slate-700 px-3.5 py-2.5 rounded-xl shrink-0">' +
        '<div>' +
          '<div class="text-[10px] uppercase tracking-wider text-slate-400 font-bold">Phase Timer</div>' +
          '<div id="phase-timer-readout" class="text-xl font-mono font-bold text-cyan-300">' + formatTime(state.timerSeconds) + '</div>' +
        '</div>' +
        '<button type="button" id="phase-timer-toggle" onclick="window.appToggleTimer()" class="px-3 py-1.5 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold">' + (state.timerRunning ? 'Pause' : 'Start') + '</button>' +
        '<button type="button" onclick="window.appResetTimer()" class="px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold">Reset</button>' +
      '</div>' +
    '</div>';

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

    const footerNav = '<div class="mt-6 pt-4 border-t border-slate-800 flex flex-wrap items-center justify-between gap-3">' +
      '<div>' +
        (prevPhase ? '<button type="button" onclick="window.appSelectPhase(\'' + prevPhase + '\')" class="px-4 py-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-bold">← Previous Phase</button>' : '') +
      '</div>' +
      '<div class="flex flex-wrap items-center gap-2">' +
        '<button type="button" onclick="window.appMarkPhaseComplete()" class="px-4 py-2 rounded-xl ' + (isPhaseDone ? 'bg-emerald-800/60 text-emerald-200 border border-emerald-600' : 'bg-emerald-600 hover:bg-emerald-500 text-white') + ' text-xs font-bold">' +
          (isPhaseDone ? '✓ Phase Marked Complete (+50 XP)' : 'Mark Phase Complete (+50 XP)') +
        '</button>' +
        (nextPhase ? '<button type="button" onclick="window.appSelectPhase(\'' + nextPhase + '\')" class="px-4 py-2 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold">Next Phase →</button>' :
          (session.hour < 5 ? '<button type="button" onclick="window.appSelectHour(' + (session.hour + 1) + ')" class="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-xs font-bold">Advance to Hour ' + (session.hour + 1) + ' →</button>' : '')) +
      '</div>' +
    '</div>';

    return hourBar + phaseBar + headerBanner + phaseBody + footerNav;
  }

  function renderOrientPhase(session) {
    const o = session.orient;
    let mapHtml = '<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 my-3">';
    o.conceptMapNodes.forEach(function(n) {
      mapHtml += '<div class="bg-slate-950/80 border border-cyan-500/30 rounded-xl p-3">' +
        '<div class="text-xs font-bold text-cyan-300 mb-1">[' + escapeHtml(n.id) + '] ' + escapeHtml(n.label) + '</div>' +
        '<div class="text-xs text-slate-300">' + escapeHtml(n.detail) + '</div>' +
      '</div>';
    });
    mapHtml += '</div>';

    let objHtml = '<ul class="space-y-1.5 text-sm text-slate-200 list-disc pl-5">';
    o.objectives.forEach(function(item) {
      objHtml += '<li>' + escapeHtml(item) + '</li>';
    });
    objHtml += '</ul>';

    let prereqHtml = '';
    o.prerequisites.forEach(function(pr) {
      prereqHtml += '<div class="bg-amber-950/20 border border-amber-500/40 rounded-xl p-3.5 mb-3">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-1">' +
          '<span class="text-sm font-bold text-amber-300">' + escapeHtml(pr.title) + '</span>' +
          '<span class="badge-pill bg-amber-500/20 text-amber-200 border border-amber-400/40">' + escapeHtml(pr.type) + '</span>' +
        '</div>' +
        '<div class="text-xs text-slate-400 italic mb-1.5">PDF Statement: ' + escapeHtml(pr.pdfStatement) + '</div>' +
        '<div class="text-xs text-amber-200/90 mb-1"><strong>Missing Assumption/Prerequisite:</strong> ' + escapeHtml(pr.missingContext) + '</div>' +
        '<div class="text-sm text-slate-100">' + escapeHtml(pr.explanation) + '</div>' +
      '</div>';
    });

    return '<div class="space-y-4">' +
      '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<h3 class="text-base font-bold text-cyan-300 mb-2">Phase 1: ORIENT (5 Minutes) — Concept Map & Where We Are in the PDF</h3>' +
        '<p class="text-sm text-slate-200 mb-2"><strong>Exact Place in PDF:</strong> ' + escapeHtml(o.placeInPdf) + '</p>' +
        '<p class="text-sm text-slate-200 mb-2"><strong>Why This Subtopic Matters:</strong> ' + escapeHtml(o.whyItMatters) + '</p>' +
        '<div class="grid grid-cols-1 md:grid-cols-2 gap-3 mt-3 text-xs bg-slate-950/60 p-3 rounded-xl border border-slate-800">' +
          '<div><strong class="text-emerald-300">Connection to Earlier Material:</strong> ' + escapeHtml(o.connections.earlier) + '</div>' +
          '<div><strong class="text-cyan-300">Connection to Later Material:</strong> ' + escapeHtml(o.connections.later) + '</div>' +
        '</div>' +
        '<h4 class="text-xs font-bold uppercase tracking-wider text-slate-400 mt-4 mb-1">Interactive Subtopic Concept Map</h4>' +
        mapHtml +
      '</div>' +
      '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<h4 class="text-base font-bold text-emerald-300 mb-2">Hour ' + session.hour + ' Learning Objectives (Strictly PDF-Grounded)</h4>' +
        objHtml +
      '</div>' +
      '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<h4 class="text-base font-bold text-amber-300 mb-2">Beginner Prerequisite Refresh & Labeled External Clarifications</h4>' +
        prereqHtml +
      '</div>' +
    '</div>';
  }

  function renderEncodePhase(session) {
    const enc = session.encode;
    let structHtml = '';
    enc.visualStructures.forEach(function(vs) {
      let inner = '';
      if (vs.steps) {
        inner = '<div class="space-y-2 mt-2">';
        vs.steps.forEach(function(st) {
          inner += '<div class="p-3 rounded-lg bg-slate-950/80 border border-slate-700/80 text-sm text-slate-100">' + escapeHtml(st) + '</div>';
        });
        inner += '</div>';
      } else if (vs.headers && vs.rows) {
        inner = '<div class="overflow-x-auto mt-2"><table class="w-full text-left border-collapse text-xs sm:text-sm">' +
          '<thead><tr class="bg-slate-800 text-cyan-300 border-b border-slate-600">';
        vs.headers.forEach(function(h) {
          inner += '<th class="p-2.5 font-bold">' + escapeHtml(h) + '</th>';
        });
        inner += '</tr></thead><tbody class="divide-y divide-slate-800">';
        vs.rows.forEach(function(r) {
          inner += '<tr class="hover:bg-slate-800/40">';
          r.forEach(function(cell, idx) {
            inner += '<td class="p-2.5 ' + (idx === 0 ? 'font-semibold text-emerald-300' : 'text-slate-200') + '">' + escapeHtml(cell) + '</td>';
          });
          inner += '</tr>';
        });
        inner += '</tbody></table></div>';
      }
      structHtml += '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4 mb-4">' +
        '<div class="flex items-center gap-2 mb-1">' +
          '<span class="badge-pill bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">' + escapeHtml(vs.type) + '</span>' +
          '<h4 class="text-base font-bold text-white">' + escapeHtml(vs.title) + '</h4>' +
        '</div>' +
        inner +
      '</div>';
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
      miscHtml += '<div class="bg-rose-950/20 border border-rose-500/40 rounded-xl p-3.5 mb-3">' +
        '<div class="text-sm font-bold text-rose-300 mb-1">❌ ' + escapeHtml(m.myth) + '</div>' +
        '<div class="text-sm text-emerald-200 mb-1">✅ <strong>PDF Standard:</strong> ' + escapeHtml(m.truth) + '</div>' +
        '<div class="text-xs text-slate-400">Citation: ' + escapeHtml(m.cite) + '</div>' +
      '</div>';
    });

    return '<div class="space-y-4">' +
      '<div class="bg-slate-900/90 border border-emerald-500/40 rounded-2xl p-4">' +
        '<h3 class="text-base font-bold text-emerald-300 mb-1">Phase 2: ENCODE & ELABORATE (15 Minutes) — ' + escapeHtml(enc.subtopicTitle) + '</h3>' +
        '<p class="text-xs text-slate-300">Step through each visual framework and click the 5 reasoning steps on every chemical reaction below to see who attacks whom, which bond breaks, and why.</p>' +
      '</div>' +
      structHtml +
      '<div class="bg-slate-900/60 border border-slate-700 rounded-2xl p-4">' +
        '<h4 class="text-base font-bold text-cyan-300 mb-3">Interactive First-Principles Reaction Reasoner (Hour ' + session.hour + ' Reactions)</h4>' +
        rxHtml +
      '</div>' +
      '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<h4 class="text-base font-bold text-rose-300 mb-2">Common Beginner Misconceptions & PDF Errata Radar</h4>' +
        miscHtml +
      '</div>' +
    '</div>';
  }

  function renderRecallPhase(session) {
    const rec = session.recall;
    const isSubmitted = !!state.recallSubmitted['H' + session.hour];
    let promptsHtml = '';
    rec.prompts.forEach(function(pr) {
      const val = state.recallInputs[pr.id] || '';
      promptsHtml += '<div class="bg-slate-950/80 border border-slate-700 rounded-xl p-4 mb-4">' +
        '<div class="flex items-center justify-between gap-2 mb-2">' +
          '<span class="badge-pill bg-violet-500/20 text-violet-300 border border-violet-500/40">' + escapeHtml(pr.type) + '</span>' +
          '<span class="text-xs text-slate-400">Closed-Book Prompt</span>' +
        '</div>' +
        '<p class="text-sm font-semibold text-white mb-2.5">' + escapeHtml(pr.question) + '</p>' +
        '<textarea id="recall-input-' + pr.id + '" oninput="window.appSaveRecallInput(\'' + pr.id + '\', this.value)" rows="3" placeholder="Type your response from memory here (no peeking at notes!)..." class="w-full rounded-lg bg-slate-900 border border-slate-600 p-3 text-sm text-white focus:border-cyan-400 focus:outline-none">' + escapeHtml(val) + '</textarea>' +
      '</div>';
    });

    return '<div class="bg-slate-900 border border-violet-500/50 rounded-2xl p-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
        '<h3 class="text-base font-bold text-violet-300">🔒 Phase 3: CLOSED-BOOK RECALL (10 Minutes) — PDF & Explanations Hidden</h3>' +
        '<span class="badge-pill bg-rose-500/20 text-rose-300 border border-rose-500/40">Retrieval Practice Mode</span>' +
      '</div>' +
      '<p class="text-xs text-slate-300 mb-4">' + escapeHtml(rec.instructions) + '</p>' +
      promptsHtml +
      '<div class="flex flex-wrap items-center justify-between gap-3 mt-4">' +
        '<span class="text-xs text-slate-400">' + (isSubmitted ? '✓ Recall submitted! You can now compare your answers in Phase 4: Check & Correct.' : 'Submit your attempt to unlock the verbatim PDF comparison in Phase 4.') + '</span>' +
        '<button type="button" onclick="window.appSubmitRecall(' + session.hour + ')" class="px-5 py-2.5 rounded-xl bg-violet-600 hover:bg-violet-500 text-white text-xs font-bold shadow-lg">Submit Recall & Unlock Phase 4 Check & Correct (+40 XP) →</button>' +
      '</div>' +
    '</div>';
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

      itemsHtml += '<div class="bg-slate-950/90 border border-slate-700 rounded-xl p-4 mb-4">' +
        '<p class="text-sm font-bold text-white mb-2">' + escapeHtml(pr.question) + '</p>' +
        '<div class="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">' +
          '<div class="p-3 rounded-lg bg-slate-900 border border-slate-700">' +
            '<div class="text-xs font-bold text-slate-400 uppercase mb-1">Your Closed-Book Response</div>' +
            '<div class="text-sm text-slate-200 whitespace-pre-wrap">' + escapeHtml(userAns) + '</div>' +
          '</div>' +
          '<div class="p-3 rounded-lg bg-emerald-950/30 border border-emerald-500/40">' +
            '<div class="text-xs font-bold text-emerald-300 uppercase mb-1">Verbatim PDF Standard & Logic</div>' +
            '<div class="text-sm text-slate-100 whitespace-pre-wrap">' + escapeHtml(pr.modelAnswer) + '</div>' +
          '</div>' +
        '</div>' +
        '<div class="p-2.5 rounded-lg bg-amber-950/30 border border-amber-500/40 text-xs text-amber-200 mb-3">' +
          '<strong>⚡ Memory Anchor:</strong> ' + escapeHtml(pr.memoryAnchor) +
        '</div>' +
        '<div class="flex flex-wrap gap-2 text-xs">' +
          '<button type="button" onclick="window.appToggleCheckTick(\'' + pr.id + '-correct\', 25)" class="px-3 py-1.5 rounded-lg border ' + (c1 ? 'bg-emerald-600 text-white border-emerald-400' : 'bg-slate-800 text-slate-300 border-slate-600') + '">✓ Got Core Idea Right (+25 XP)</button>' +
          '<button type="button" onclick="window.appToggleCheckTick(\'' + pr.id + '-missing\', 15)" class="px-3 py-1.5 rounded-lg border ' + (c2 ? 'bg-cyan-600 text-white border-cyan-400' : 'bg-slate-800 text-slate-300 border-slate-600') + '">🔍 Caught a Missing Detail / Reagent (+15 XP)</button>' +
          '<button type="button" onclick="window.appToggleCheckTick(\'' + pr.id + '-hyper\', 50)" class="px-3 py-1.5 rounded-lg border ' + (c3 ? 'bg-amber-500 text-slate-950 font-bold border-amber-300' : 'bg-slate-800 text-amber-300 border-amber-500/40') + '">💡 Fixed High-Confidence Error (Hypercorrection Badge +50 XP!)</button>' +
        '</div>' +
      '</div>';
    });

    return '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
      '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
        '<h3 class="text-base font-bold text-amber-300">Phase 4: CHECK & CORRECT (5 Minutes) — Hypercorrection & Memory Anchors</h3>' +
        (isSubmitted ? '<span class="badge-pill bg-emerald-500/20 text-emerald-300">Recall Unlocked</span>' : '<span class="badge-pill bg-amber-500/20 text-amber-300">Tip: Complete Phase 3 Recall First!</span>') +
      '</div>' +
      '<p class="text-xs text-slate-300 mb-4">Compare your response against the PDF standard below. Click the diagnostic buttons to log what you got right and trigger the <strong>Hypercorrection Effect</strong> on any high-confidence errors!</p>' +
      itemsHtml +
    '</div>';
  }

  function renderInterleavePhase(session) {
    const questions = session.interleave;
    let qHtml = '';

    questions.forEach(function(q, idx) {
      const ansState = state.answeredQuestions[q.id];
      const diffColors = {
        Easy: 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40',
        Medium: 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40',
        Challenge: 'bg-amber-500/20 text-amber-300 border-amber-500/40'
      };
      const badgeClass = diffColors[q.difficulty] || 'bg-rose-500/20 text-rose-300 border-rose-500/40';

      let controlHtml = '';
      if (q.options) {
        controlHtml = '<div class="space-y-2 my-3">';
        q.options.forEach(function(opt, oIdx) {
          let btnStyle = 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200';
          if (ansState) {
            if (oIdx === q.correctIndex) {
              btnStyle = 'bg-emerald-950/80 border-emerald-400 text-emerald-200 font-bold';
            } else if (ansState.choice === oIdx && !ansState.correct) {
              btnStyle = 'bg-rose-950/80 border-rose-400 text-rose-200';
            }
          }
          controlHtml += '<button type="button" onclick="window.appAnswerMcq(\'' + q.id + '\', ' + session.hour + ', ' + oIdx + ')" class="w-full text-left p-3 rounded-xl border text-sm transition-all ' + btnStyle + '">' +
            escapeHtml(opt) +
          '</button>';
        });
        controlHtml += '</div>';
      } else if (q.acceptedAnswers) {
        const prevVal = ansState ? (ansState.text || '') : '';
        controlHtml = '<div class="flex flex-col sm:flex-row gap-2 my-3">' +
          '<input type="text" id="blank-input-' + q.id + '" value="' + escapeHtml(prevVal) + '" placeholder="Type your answer..." class="flex-1 rounded-xl bg-slate-900 border border-slate-600 px-3.5 py-2.5 text-sm text-white focus:border-cyan-400 focus:outline-none" />' +
          '<button type="button" onclick="window.appAnswerBlank(\'' + q.id + '\', ' + session.hour + ')" class="px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold shrink-0">Check Answer</button>' +
        '</div>';
      }

      let feedbackHtml = '';
      if (ansState) {
        feedbackHtml = '<div class="p-3.5 rounded-xl border mt-2 text-xs sm:text-sm ' + (ansState.correct ? 'bg-emerald-950/40 border-emerald-500/50 text-emerald-100' : 'bg-rose-950/40 border-rose-500/50 text-rose-100') + '">' +
          '<div class="font-bold mb-1">' + (ansState.correct ? '✓ Correct! (+30 XP)' : '✗ Not quite — let\'s fix the reasoning:') + '</div>' +
          '<div class="mb-1"><strong>Underlying PDF Principle:</strong> ' + escapeHtml(q.explanation) + '</div>' +
          '<div class="mb-1 text-amber-200"><strong>Why Distractors Trap Learners:</strong> ' + escapeHtml(q.distractorWhy) + '</div>' +
          '<div class="text-xs text-cyan-300 font-semibold">📖 Exact PDF Location to Revisit: ' + escapeHtml(q.pdfRef) + ' (Topic: ' + escapeHtml(q.topic) + ')</div>' +
        '</div>';
      }

      qHtml += '<div class="bg-slate-950/90 border border-slate-700 rounded-2xl p-4 mb-4">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
          '<div class="flex items-center gap-2">' +
            '<span class="badge-pill border ' + badgeClass + '">' + escapeHtml(q.difficulty) + '</span>' +
            '<span class="badge-pill bg-slate-800 text-slate-300 border border-slate-600">' + escapeHtml(q.format) + '</span>' +
          '</div>' +
          '<span class="text-xs text-slate-400">Item ' + (idx + 1) + ' of ' + questions.length + '</span>' +
        '</div>' +
        '<p class="text-sm sm:text-base font-semibold text-white">' + escapeHtml(q.question) + '</p>' +
        controlHtml +
        feedbackHtml +
      '</div>';
    });

    // Weak topics summary
    const weakKeys = Object.keys(state.weakTopics).filter(function(k) { return state.weakTopics[k] > 0; });
    const weakHtml = weakKeys.length > 0
      ? '<div class="p-3 rounded-xl bg-rose-950/30 border border-rose-500/40 text-xs text-rose-200 mb-4"><strong>Topics Flagged for Extra Review:</strong> ' + escapeHtml(weakKeys.join(', ')) + '</div>'
      : '<div class="p-3 rounded-xl bg-emerald-950/30 border border-emerald-500/40 text-xs text-emerald-200 mb-4"><strong>Weak Topic Radar:</strong> Zero missed topics so far — keep your streak alive!</div>';

    return '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
      '<h3 class="text-base font-bold text-cyan-300 mb-1">Phase 5: INTERLEAVED EXERCISE (20 Minutes) — Mixed-Format Practice & Boss Challenge</h3>' +
      '<p class="text-xs text-slate-300 mb-3">Answer each question below for immediate diagnostic feedback grounded in the textbook.</p>' +
      weakHtml +
      qHtml +
    '</div>';
  }

  function renderExitPhase(session) {
    const ex = session.exit;
    const savedQ = state.exitQuestions['H' + session.hour] || '';

    let promptsHtml = '<div class="space-y-1.5 my-2">';
    ex.prompts.forEach(function(p) {
      promptsHtml += '<button type="button" onclick="window.appUseExitPrompt(' + session.hour + ', \'' + escapeHtml(p).replace(/'/g, "\\'") + '\')" class="block w-full text-left p-2.5 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-700 text-xs text-cyan-300">💡 Click to insert prompt: "' + escapeHtml(p) + '"</button>';
    });
    promptsHtml += '</div>';

    let termsHtml = '<ul class="list-disc pl-5 space-y-1 text-xs sm:text-sm text-slate-200">';
    ex.primer.keyTerms.forEach(function(t) {
      termsHtml += '<li>' + escapeHtml(t) + '</li>';
    });
    termsHtml += '</ul>';

    let corrHtml = '<ul class="list-disc pl-5 space-y-1 text-xs sm:text-sm text-emerald-200">';
    ex.primer.correctedMisconceptions.forEach(function(c) {
      corrHtml += '<li>' + escapeHtml(c) + '</li>';
    });
    corrHtml += '</ul>';

    return '<div class="space-y-4">' +
      '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<h3 class="text-base font-bold text-emerald-300 mb-1">Phase 6: EXIT TICKET (5 Minutes) — Synthesis Questions for Next Session</h3>' +
        '<p class="text-xs text-slate-300 mb-2">Write 1–2 synthesis questions below that you will answer at the start of your next study session (or click one of the starter prompts):</p>' +
        promptsHtml +
        '<textarea id="exit-ticket-input" oninput="window.appSaveExitTicket(' + session.hour + ', this.value)" rows="3" placeholder="Write your 1–2 synthesis questions here..." class="w-full rounded-xl bg-slate-950 border border-slate-600 p-3 text-sm text-white mt-2 focus:border-emerald-400 focus:outline-none">' + escapeHtml(savedQ) + '</textarea>' +
        '<div class="mt-2 flex justify-end">' +
          '<button type="button" onclick="window.appLockExitTicket(' + session.hour + ')" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">Save Exit Ticket & Unlock Badge (+50 XP)</button>' +
        '</div>' +
      '</div>' +
      '<div class="bg-slate-900 border border-cyan-500/50 rounded-2xl p-4">' +
        '<div class="flex items-center justify-between gap-2 mb-2">' +
          '<h4 class="text-base font-bold text-cyan-300">📋 Auto-Generated Next Session Primer (Hour ' + session.hour + ' Summary)</h4>' +
          '<span class="badge-pill bg-cyan-500/20 text-cyan-200 border border-cyan-500/40">Study Sheet</span>' +
        '</div>' +
        '<div class="p-3 rounded-xl bg-slate-950 border border-slate-800 text-sm text-white mb-3">' +
          '<strong class="text-emerald-300">Today\'s Core Insight:</strong> ' + escapeHtml(ex.primer.coreInsight) +
        '</div>' +
        '<div class="grid grid-cols-1 md:grid-cols-2 gap-3 mb-3">' +
          '<div class="p-3 rounded-xl bg-slate-950 border border-slate-800">' +
            '<div class="text-xs font-bold uppercase text-cyan-300 mb-1.5">Key Terms & Definitions</div>' +
            termsHtml +
          '</div>' +
          '<div class="p-3 rounded-xl bg-slate-950 border border-slate-800">' +
            '<div class="text-xs font-bold uppercase text-emerald-300 mb-1.5">Corrected Misconceptions & Errata</div>' +
            corrHtml +
          '</div>' +
        '</div>' +
        '<div class="p-3 rounded-xl bg-slate-950 border border-slate-800 text-xs sm:text-sm text-slate-200 space-y-1.5">' +
          '<div><strong class="text-amber-300">📖 PDF Pages/Sections to Review:</strong> ' + escapeHtml(ex.primer.pdfPagesToReview) + '</div>' +
          '<div><strong class="text-violet-300">🚀 Preview of Next Subtopic:</strong> ' + escapeHtml(ex.primer.nextSessionPreview) + '</div>' +
        '</div>' +
      '</div>' +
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
      filterBtns += '<button type="button" onclick="window.appSetAtlasFilter(\'' + f.id + '\')" class="px-3 py-1.5 rounded-xl text-xs font-bold border ' +
        (active ? 'bg-emerald-600 text-white border-emerald-400' : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500') + '">' +
        escapeHtml(f.label) + '</button>';
    });
    filterBtns += '</div>';

    let cardsHtml = '';
    filtered.forEach(function(rx) {
      cardsHtml += renderReactionReasonerCard(rx);
    });

    return '<div class="space-y-4">' +
      '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<h2 class="text-lg font-extrabold text-white mb-1">Complete 36-Reaction First-Principles Reasoning Atlas</h2>' +
        '<p class="text-xs text-slate-300 mb-3">Every single chemical reaction in Unit 8 (pp. 277–299) broken down for a complete beginner: 1. Polarity (δ+/δ-), 2. Who Attacks Whom, 3. Bonds Broken & Formed, 4. Why the Condition Matters, and 5. 1-Line Memory Rule.</p>' +
        '<div class="flex flex-col sm:flex-row gap-2 mb-3">' +
          '<input type="text" value="' + escapeHtml(state.rxSearch) + '" oninput="window.appSetAtlasSearch(this.value)" placeholder="Search by reagent, product, or name (e.g. SOCl2, AgCN, Grignard, phosgene, Saytzeff)..." class="flex-1 rounded-xl bg-slate-950 border border-slate-700 px-3.5 py-2 text-sm text-white focus:border-cyan-400 focus:outline-none" />' +
        '</div>' +
        filterBtns +
      '</div>' +
      '<div>' + (cardsHtml || '<div class="p-6 text-center text-slate-400 bg-slate-900 rounded-2xl border border-slate-800">No reactions match your search filter.</div>') + '</div>' +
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
    let subNav = '<div class="flex flex-wrap gap-2 mb-4">';
    [
      { id: 'ex81', label: 'Exercise 8.1 (All 19 MCQs, pp. 300–302)' },
      { id: 'ex82', label: 'Exercise 8.2 (All 16 Short Questions, pp. 302–305)' },
      { id: 'ex83', label: 'Exercise 8.3 (4 Long Problems & 5 Conversions, pp. 305–306)' },
      { id: 'bingo', label: 'Play 5×5 Haloalkane Bingo (25 Clues, pp. 306–307)' }
    ].forEach(function(t) {
      const active = sub === t.id;
      subNav += '<button type="button" onclick="window.appSetExamSubTab(\'' + t.id + '\')" class="px-3.5 py-2 rounded-xl text-xs font-bold border transition-all ' +
        (active ? 'bg-cyan-600 text-white border-cyan-400 shadow-md' : 'bg-slate-900 text-slate-300 border-slate-700 hover:border-slate-500') + '">' +
        escapeHtml(t.label) + '</button>';
    });
    subNav += '</div>';

    let body = '';
    if (sub === 'ex81') {
      let score = 0;
      DATA.exercises.ex8_1_mcqs.forEach(function(m) {
        if (state.ex81Answers[m.num] === m.ans) score++;
      });
      body += '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4 mb-4 flex items-center justify-between">' +
        '<div><h3 class="text-base font-bold text-white">Exercise 8.1: All 19 Textbook Multiple-Choice Questions</h3><p class="text-xs text-slate-400">Textbook pp. 300–302 (PDF pp. 304–306)</p></div>' +
        '<div class="px-3.5 py-1.5 rounded-xl bg-emerald-950 border border-emerald-500/40 text-emerald-300 text-sm font-bold">Score: ' + score + ' / 19</div>' +
      '</div>';
      DATA.exercises.ex8_1_mcqs.forEach(function(m) {
        const chosen = state.ex81Answers[m.num];
        let opts = '<div class="grid grid-cols-1 sm:grid-cols-2 gap-2 my-2.5">';
        m.options.forEach(function(o, oIdx) {
          let cls = 'bg-slate-950 hover:bg-slate-800 border-slate-700 text-slate-200';
          if (chosen !== undefined) {
            if (oIdx === m.ans) cls = 'bg-emerald-950/90 border-emerald-400 text-emerald-200 font-bold';
            else if (oIdx === chosen) cls = 'bg-rose-950/90 border-rose-400 text-rose-200';
          }
          opts += '<button type="button" onclick="window.appAnswerEx81(' + m.num + ', ' + oIdx + ')" class="p-2.5 rounded-xl border text-left text-xs sm:text-sm ' + cls + '">' + escapeHtml(o) + '</button>';
        });
        opts += '</div>';
        const fb = chosen !== undefined
          ? '<div class="p-3 rounded-lg bg-slate-950 border border-slate-700 text-xs text-cyan-200 mt-2"><strong>Explanation:</strong> ' + escapeHtml(m.why) + '</div>'
          : '';
        body += '<div class="bg-slate-900/90 border border-slate-700 rounded-xl p-4 mb-3">' +
          '<p class="text-sm font-bold text-white">' + escapeHtml(m.q) + '</p>' +
          opts + fb +
        '</div>';
      });
    } else if (sub === 'ex82') {
      body += '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4 mb-4">' +
        '<h3 class="text-base font-bold text-white">Exercise 8.2: All 16 Textbook Short-Answer Questions</h3>' +
        '<p class="text-xs text-slate-400">Try answering mentally or on paper first, then click "Reveal Complete PDF Model Answer" to verify.</p>' +
      '</div>';
      DATA.exercises.ex8_2_short.forEach(function(item) {
        const rev = !!state.ex82Revealed[item.num];
        body += '<div class="bg-slate-900/90 border border-slate-700 rounded-xl p-4 mb-3">' +
          '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
            '<span class="badge-pill bg-cyan-500/20 text-cyan-300 border border-cyan-500/40">' + escapeHtml(item.num) + '</span>' +
            '<button type="button" onclick="window.appToggleEx82(\'' + item.num + '\')" class="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-emerald-300 text-xs font-bold border border-emerald-500/30">' + (rev ? 'Hide Answer' : 'Reveal Complete PDF Model Answer') + '</button>' +
          '</div>' +
          '<p class="text-sm font-bold text-white mb-2">' + escapeHtml(item.q) + '</p>' +
          (rev ? '<div class="p-3.5 rounded-xl bg-slate-950 border border-emerald-500/40 text-xs sm:text-sm text-slate-100 whitespace-pre-wrap">' + escapeHtml(item.ans) + '</div>' : '') +
        '</div>';
      });
    } else if (sub === 'ex83') {
      body += '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4 mb-4">' +
        '<h3 class="text-base font-bold text-white">Exercise 8.3: All 4 Comprehensive Multi-Step Problems & 5 Conversions (pp. 305–306)</h3>' +
        '<p class="text-xs text-slate-400">Step-by-step first-principles solutions for every multi-step roadmap and conversion at the end of Unit 8.</p>' +
      '</div>';
      DATA.exercises.ex8_3_long.forEach(function(item, i) {
        const key = 'L' + i;
        const rev = state.ex83Revealed[key] !== false; // shown by default or toggleable
        body += '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4 mb-4">' +
          '<div class="flex flex-wrap items-center justify-between gap-2 mb-2">' +
            '<span class="badge-pill bg-amber-500/20 text-amber-300 border border-amber-500/40">' + escapeHtml(item.num) + '</span>' +
            '<button type="button" onclick="window.appToggleEx83(\'' + key + '\')" class="px-3 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 text-xs font-bold">' + (rev ? 'Collapse Solution' : 'Expand Step-by-Step Solution') + '</button>' +
          '</div>' +
          '<p class="text-sm font-bold text-white mb-3">' + escapeHtml(item.q) + '</p>' +
          (rev ? '<div class="p-3.5 rounded-xl bg-slate-950 border border-cyan-500/40 text-xs sm:text-sm text-slate-100 whitespace-pre-wrap font-mono leading-relaxed">' + escapeHtml(item.ans) + '</div>' : '') +
        '</div>';
      });
    } else if (sub === 'bingo') {
      const clues = DATA.exercises.bingo25;
      const curClue = clues[state.bingoCurrentClueIdx] || clues[0];
      const markedCount = Object.keys(state.bingoMarked).length;

      let gridHtml = '<div class="grid grid-cols-5 gap-2 my-4">';
      state.bingoBoard.forEach(function(cell, idx) {
        const isMarked = !!state.bingoMarked[idx];
        gridHtml += '<button type="button" onclick="window.appClickBingoCell(' + idx + ')" class="bingo-cell border ' +
          (isMarked ? 'marked' : 'bg-slate-900 hover:bg-slate-800 border-slate-700 text-slate-200') + '">' +
          escapeHtml(cell.term) +
        '</button>';
      });
      gridHtml += '</div>';

      body += '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-3">' +
          '<div><h3 class="text-base font-bold text-emerald-300">5×5 Haloalkane Bingo Arena (Textbook pp. 306–307)</h3><p class="text-xs text-slate-400">Read the active textbook clue below and tap the matching term on the 5×5 board!</p></div>' +
          '<div class="flex items-center gap-2">' +
            '<span class="badge-pill bg-emerald-500/20 text-emerald-300 border border-emerald-500/40">Matched: ' + markedCount + ' / 25</span>' +
            '<button type="button" onclick="window.appShuffleBingo()" class="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs font-bold text-slate-200">Reset / Shuffle Board</button>' +
          '</div>' +
        '</div>' +
        '<div class="p-4 rounded-xl bg-cyan-950/50 border border-cyan-500/50 mb-3">' +
          '<div class="flex items-center justify-between text-xs text-cyan-300 font-bold mb-1">' +
            '<span>ACTIVE CLUE (' + (state.bingoCurrentClueIdx + 1) + ' of 25)</span>' +
            '<div class="flex gap-1.5">' +
              '<button type="button" onclick="window.appStepBingoClue(-1)" class="px-2 py-0.5 rounded bg-slate-800 text-slate-200">← Prev Clue</button>' +
              '<button type="button" onclick="window.appStepBingoClue(1)" class="px-2 py-0.5 rounded bg-slate-800 text-slate-200">Next Clue →</button>' +
            '</div>' +
          '</div>' +
          '<p class="text-sm sm:text-base font-bold text-white">' + escapeHtml(curClue.clue) + '</p>' +
          (state.bingoFeedback ? '<div class="mt-2 text-xs font-bold text-amber-300">' + escapeHtml(state.bingoFeedback) + '</div>' : '') +
        '</div>' +
        gridHtml +
      '</div>';
    }

    return subNav + body;
  }

  // =========================================================================
  // RENDER TAB 4: BLUEPRINT, FUNDAMENTALS FIRST & ERRATA AUDIT
  // =========================================================================
  function renderBlueprintTab() {
    let fundHtml = '';
    DATA.fundamentalsFirst.forEach(function(f) {
      fundHtml += '<div class="bg-slate-950 border border-slate-800 rounded-xl p-3.5 mb-3">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-1">' +
          '<span class="text-sm font-bold text-emerald-300">' + escapeHtml(f.term) + ' <code class="text-cyan-300">(' + escapeHtml(f.symbol) + ')</code></span>' +
          '<span class="badge-pill bg-amber-500/20 text-amber-200 border border-amber-500/40">' + escapeHtml(f.sourceType) + ' • ' + escapeHtml(f.pdfCite) + '</span>' +
        '</div>' +
        '<div class="text-xs text-slate-400 italic mb-1">PDF Quote: ' + escapeHtml(f.pdfQuote) + '</div>' +
        '<div class="text-xs text-amber-200/90 mb-1"><strong>Unstated Assumption / Context:</strong> ' + escapeHtml(f.missingAssumption) + '</div>' +
        '<div class="text-sm text-slate-100 mb-1">' + escapeHtml(f.plainExplanation) + '</div>' +
        '<div class="text-xs text-cyan-300"><strong>Why It Matters:</strong> ' + escapeHtml(f.whyItMatters) + '</div>' +
      '</div>';
    });

    let errHtml = '';
    DATA.textbookErrata.forEach(function(e) {
      errHtml += '<div class="bg-rose-950/20 border border-rose-500/40 rounded-xl p-3.5 mb-3">' +
        '<div class="flex flex-wrap items-center justify-between gap-2 mb-1">' +
          '<span class="badge-pill bg-rose-500/20 text-rose-300 border border-rose-500/40">' + escapeHtml(e.id) + '</span>' +
          '<span class="text-xs font-bold text-slate-300">' + escapeHtml(e.page) + '</span>' +
        '</div>' +
        '<div class="text-xs text-rose-200 mb-1"><strong>Printed in PDF:</strong> ' + escapeHtml(e.printed) + '</div>' +
        '<div class="text-xs text-amber-200 mb-1"><strong>Technical Issue:</strong> ' + escapeHtml(e.issue) + '</div>' +
        '<div class="text-xs text-emerald-200"><strong>Exam Resolution:</strong> ' + escapeHtml(e.resolution) + '</div>' +
      '</div>';
    });

    return '<div class="space-y-4">' +
      '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<h2 class="text-lg font-extrabold text-white mb-1">8-Part Blueprint, Fundamentals Briefing & Source-Integrity Audit</h2>' +
        '<p class="text-xs text-slate-300 mb-3">Primary Source: ' + escapeHtml(DATA.meta.sourcePdf) + '</p>' +
        '<div class="flex flex-wrap gap-2">' +
          '<button type="button" onclick="window.appResetAllProgress()" class="px-3.5 py-2 rounded-xl bg-rose-900/60 hover:bg-rose-800 text-rose-200 border border-rose-600/50 text-xs font-bold">Reset Saved Progress</button>' +
        '</div>' +
      '</div>' +
      '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<h3 class="text-base font-bold text-emerald-300 mb-2">Fundamentals First Briefing (Zero-Jargon Beginner Definitions & Labeled Clarifications)</h3>' +
        fundHtml +
      '</div>' +
      '<div class="bg-slate-900 border border-slate-700 rounded-2xl p-4">' +
        '<h3 class="text-base font-bold text-rose-300 mb-2">Source-Integrity Audit: All 8 Flagged Textbook Typos in Unit 8 (pp. 277–307)</h3>' +
        errHtml +
      '</div>' +
    '</div>';
  }

  // =========================================================================
  // MAIN RENDER LOOP
  // =========================================================================
  function renderApp() {
    const root = document.getElementById('app-root');
    if (!root) return;

    const mastery = computeMasteryPercent();
    const navTabs = [
      { id: 'campaign', label: '1. 5-Hour Study Campaign' },
      { id: 'atlas', label: '2. 36-Reaction Reasoner Atlas' },
      { id: 'exam', label: '3. Textbook Exam & 5×5 Bingo' },
      { id: 'blueprint', label: '4. Fundamentals & Errata Audit' }
    ];

    let navHtml = '<div class="flex flex-wrap gap-1.5 mt-3">';
    navTabs.forEach(function(t) {
      const active = state.activeMainTab === t.id;
      navHtml += '<button type="button" onclick="window.appSetMainTab(\'' + t.id + '\')" class="px-3.5 py-2 rounded-xl text-xs sm:text-sm font-bold transition-all ' +
        (active ? 'bg-gradient-to-r from-emerald-600 to-cyan-600 text-white shadow-md' : 'bg-slate-800/90 text-slate-300 hover:bg-slate-700') + '">' +
        escapeHtml(t.label) + '</button>';
    });
    navHtml += '</div>';

    let mainBody = '';
    if (state.activeMainTab === 'campaign') mainBody = renderCampaignTab();
    else if (state.activeMainTab === 'atlas') mainBody = renderAtlasTab();
    else if (state.activeMainTab === 'exam') mainBody = renderExamTab();
    else mainBody = renderBlueprintTab();

    root.innerHTML =
      '<header class="sticky top-0 z-40 bg-slate-950/95 backdrop-blur border-b border-slate-800 px-3 sm:px-6 py-3">' +
        '<div class="max-w-6xl mx-auto">' +
          '<div class="flex flex-wrap items-center justify-between gap-2">' +
            '<div class="flex items-center gap-2.5">' +
              '<div class="w-9 h-9 rounded-xl bg-gradient-to-br from-emerald-500 to-cyan-600 flex items-center justify-center font-black text-slate-950 text-sm shadow">R–X</div>' +
              '<div>' +
                '<h1 class="text-sm sm:text-base font-extrabold text-white leading-tight">Haloalkanes Molecular Mastery Lab</h1>' +
                '<div class="text-[11px] text-slate-400">Grade 12 Chemistry • Unit 8 (pp. 277–307) • Beginner First-Principles Edition</div>' +
              '</div>' +
            '</div>' +
            '<div class="flex flex-wrap items-center gap-2 text-xs">' +
              '<div class="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-emerald-300 font-bold">⚡ ' + state.xp + ' XP</div>' +
              '<div class="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-amber-300 font-bold">🔥 Streak: ' + state.streak + '</div>' +
              '<div class="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-cyan-300 font-bold">📊 Mastery: ' + mastery + '%</div>' +
              '<div class="px-2.5 py-1 rounded-lg bg-slate-900 border border-slate-700 text-violet-300 font-bold">💡 Hypercorrections: ' + state.hypercorrectionCount + '</div>' +
              '<button type="button" onclick="window.appToggleSound()" class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-200 font-semibold">' + (state.soundEnabled ? '🔊 Sound On' : '🔇 Muted') + '</button>' +
            '</div>' +
          '</div>' +
          navHtml +
        '</div>' +
      '</header>' +
      '<main class="max-w-6xl mx-auto px-3 sm:px-6 py-5">' +
        mainBody +
      '</main>';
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
  });
})();
