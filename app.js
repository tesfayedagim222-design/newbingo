/* ==========================================================================
   DIL BINGO — Vanilla JS Multiplayer Engine & UI Controller
   ========================================================================== */

'use strict';

const STORAGE_KEY = 'dil_bingo_state_v2';
const ROOM_SYNC_KEY = 'dil_bingo_shared_room_v2';
const ROOM_CHANNEL_NAME = 'dil_bingo_room_v2';
const INTERMISSION_SECONDS = 45;
const AUTO_DRAW_MS = 3500;
const TOTAL_CARTELLAS = 300;
const MAX_ROOM_PLAYERS = 300;
const DERASH_PAYOUT_RATE = 0.8; // 80% of total placed stakes (20% house fee)
const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'];

const BOT_WINNER_NAMES = [
  'Abebe K.',
  'Sara T.',
  'Dawit M.',
  'Hana G.',
  'Yonas B.',
  'Mekdes A.',
  'Bereket S.',
  'Tigist D.',
  'Robel H.',
  'Selam W.',
  'Chala N.',
  'Bontu K.',
];

const PAYMENT_METHODS = {
  telebirr: {
    id: 'telebirr',
    name: 'Telebirr',
    type: 'Mobile Wallet',
    kind: 'phone',
    depositTitle: 'Send via Telebirr App or *127#',
    depositAccount: 'DIL BINGO Telebirr: 0911-00-2510',
    depositNote: 'Transfer your chosen ETB amount, then enter your Telebirr number and transaction reference.',
    withdrawTitle: 'Withdraw to Telebirr Wallet',
    withdrawNote: 'Enter your registered Telebirr mobile number and full name to withdraw ETB.',
    accountLabelDeposit: 'Your Telebirr Phone Number',
    accountLabelWithdraw: 'Destination Telebirr Number',
    accountPlaceholder: 'e.g. 0912345678',
    refLabelDeposit: 'Telebirr Transaction Ref / Sender Name',
    refPlaceholderDeposit: 'e.g. TX26120984 or Abebe Kebede',
    refLabelWithdraw: 'Telebirr Account Holder Name',
    refPlaceholderWithdraw: 'e.g. Abebe Kebede',
  },
  cbe: {
    id: 'cbe',
    name: 'CBE',
    type: 'Bank Account',
    kind: 'account',
    depositTitle: 'Transfer via Commercial Bank of Ethiopia (CBE)',
    depositAccount: 'CBE Account: 1000482910537 · DIL BINGO',
    depositNote: 'Send via CBE Mobile Banking or branch, then enter your CBE account and FT reference.',
    withdrawTitle: 'Withdraw to CBE Bank Account',
    withdrawNote: 'Enter your 13-digit CBE account number and account holder full name.',
    accountLabelDeposit: 'Your CBE Account Number',
    accountLabelWithdraw: 'Destination CBE Account Number',
    accountPlaceholder: 'e.g. 1000123456789',
    refLabelDeposit: 'CBE FT Reference / Sender Name',
    refPlaceholderDeposit: 'e.g. FT26120CBE45 or Sender Name',
    refLabelWithdraw: 'CBE Account Holder Full Name',
    refPlaceholderWithdraw: 'e.g. Abebe Kebede',
  },
  cbe_birr: {
    id: 'cbe_birr',
    name: 'CBE Birr',
    type: 'Mobile Money',
    kind: 'phone',
    depositTitle: 'Send via CBE Birr App or *847#',
    depositAccount: 'DIL BINGO CBE Birr: 0911-00-8470',
    depositNote: 'Pay with CBE Birr, then provide your CBE Birr mobile number and receipt reference.',
    withdrawTitle: 'Withdraw to CBE Birr Wallet',
    withdrawNote: 'Enter your CBE Birr mobile number and registered full name.',
    accountLabelDeposit: 'Your CBE Birr Phone Number',
    accountLabelWithdraw: 'Destination CBE Birr Number',
    accountPlaceholder: 'e.g. 0911223344',
    refLabelDeposit: 'CBE Birr Receipt Ref / Sender Name',
    refPlaceholderDeposit: 'e.g. CB8472910 or Sender Name',
    refLabelWithdraw: 'CBE Birr Account Holder Name',
    refPlaceholderWithdraw: 'e.g. Abebe Kebede',
  },
  awash: {
    id: 'awash',
    name: 'Awash Bank',
    type: 'Bank Account',
    kind: 'account',
    depositTitle: 'Transfer via Awash Bank (AwashBirr / Branch)',
    depositAccount: 'Awash Account: 0132089145200 · DIL BINGO',
    depositNote: 'Send ETB to the Awash account above, then enter your account number and reference.',
    withdrawTitle: 'Withdraw to Awash Bank Account',
    withdrawNote: 'Enter your Awash Bank account number and account holder full name.',
    accountLabelDeposit: 'Your Awash Bank Account Number',
    accountLabelWithdraw: 'Destination Awash Account Number',
    accountPlaceholder: 'e.g. 0132012345678',
    refLabelDeposit: 'Awash Reference ID / Sender Name',
    refPlaceholderDeposit: 'e.g. AW26120911 or Sender Name',
    refLabelWithdraw: 'Awash Account Holder Full Name',
    refPlaceholderWithdraw: 'e.g. Abebe Kebede',
  },
};

const TELEGRAM_THEME_COLOR = '#0b1120';

function getTelegramWebApp() {
  if (typeof window === 'undefined') return null;
  const tg = window.Telegram && window.Telegram.WebApp;
  if (!tg || typeof tg !== 'object') return null;
  return tg;
}

function getTelegramUserProfile(tg) {
  const user = tg && tg.initDataUnsafe && tg.initDataUnsafe.user;
  if (!user || user.id === undefined || user.id === null) return null;
  const rawId = String(user.id).replace(/[^a-zA-Z0-9_-]/g, '');
  if (!rawId) return null;

  const firstName = typeof user.first_name === 'string' ? user.first_name.trim() : '';
  const lastName = typeof user.last_name === 'string' ? user.last_name.trim() : '';
  const username = typeof user.username === 'string' ? user.username.trim() : '';
  const lastInitial = lastName ? ` ${lastName.charAt(0).toUpperCase()}.` : '';
  let displayName = `${firstName}${lastInitial}`.trim();
  if (!displayName && username) {
    displayName = username;
  }
  if (!displayName) {
    displayName = `Player ${rawId.slice(-4)}`;
  }

  return {
    telegramId: rawId,
    playerId: `tg_${rawId}`,
    username,
    displayName: displayName.slice(0, 20),
  };
}

const telegramInitialProfile = getTelegramUserProfile(getTelegramWebApp());

const PEER_ID = telegramInitialProfile
  ? telegramInitialProfile.playerId
  : typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
    ? crypto.randomUUID()
    : `peer-${Math.random().toString(36).slice(2, 10)}-${Date.now().toString(36)}`;

/* --------------------------------------------------------------------------
   Deterministic Cartella Generator (1–300)
   -------------------------------------------------------------------------- */

const cartellaCache = new Map();

function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getCartellaGrid(id) {
  if (cartellaCache.has(id)) {
    return cartellaCache.get(id);
  }
  const rng = mulberry32(id * 2654435761 + 104729);
  const ranges = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75],
  ];

  // Build columns then transpose to rows [row][col]
  const columns = ranges.map(([min, max], colIdx) => {
    const pool = [];
    for (let n = min; n <= max; n++) {
      pool.push(n);
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picked = pool.slice(0, 5);
    if (colIdx === 2) {
      picked[2] = 'FREE';
    }
    return picked;
  });

  const grid = Array.from({ length: 5 }, (_, r) =>
    Array.from({ length: 5 }, (__, c) => columns[c][r])
  );

  cartellaCache.set(id, grid);
  return grid;
}

function getBallLetter(num) {
  if (num <= 15) return 'B';
  if (num <= 30) return 'I';
  if (num <= 45) return 'N';
  if (num <= 60) return 'G';
  return 'O';
}

function formatBall(num) {
  return `${getBallLetter(num)}-${num}`;
}

function formatTimer(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const mins = String(Math.floor(s / 60)).padStart(2, '0');
  const secs = String(s % 60).padStart(2, '0');
  return `${mins}:${secs}`;
}

/* --------------------------------------------------------------------------
   Winning Pattern Evaluation (Any Line, Four Corners, X-Pattern, Full House)
   -------------------------------------------------------------------------- */

const FREE_CELL_INDEX = 12; // Center FREE space (row 2, col 2) on a 0–24 5x5 grid

function getAllLines() {
  const lines = [];
  for (let r = 0; r < 5; r++) {
    const coords = [0, 1, 2, 3, 4].map((c) => [r, c]);
    lines.push({
      label: `Row ${r + 1}`,
      coords,
      indices: coords.map(([row, col]) => row * 5 + col),
    });
  }
  for (let c = 0; c < 5; c++) {
    const coords = [0, 1, 2, 3, 4].map((r) => [r, c]);
    lines.push({
      label: `Col ${c + 1}`,
      coords,
      indices: coords.map(([row, col]) => row * 5 + col),
    });
  }
  const mainDiagCoords = [0, 1, 2, 3, 4].map((i) => [i, i]);
  lines.push({
    label: 'Main Diagonal',
    coords: mainDiagCoords,
    indices: mainDiagCoords.map(([row, col]) => row * 5 + col),
  });
  const antiDiagCoords = [0, 1, 2, 3, 4].map((i) => [i, 4 - i]);
  lines.push({
    label: 'Anti-Diagonal',
    coords: antiDiagCoords,
    indices: antiDiagCoords.map(([row, col]) => row * 5 + col),
  });
  return lines;
}

const WINNING_LINES = getAllLines();

const FOUR_CORNERS_DEF = {
  label: 'Four Corners',
  coords: [
    [0, 0],
    [0, 4],
    [2, 2],
    [4, 0],
    [4, 4],
  ],
  indices: [0, 4, 12, 20, 24],
};

const X_PATTERN_DEF = {
  label: 'X-Pattern',
  coords: [
    [0, 0],
    [0, 4],
    [1, 1],
    [1, 3],
    [2, 2],
    [3, 1],
    [3, 3],
    [4, 0],
    [4, 4],
  ],
  indices: [0, 4, 6, 8, 12, 16, 18, 20, 24],
};

const FULL_HOUSE_DEF = {
  label: 'Full House',
  coords: Array.from({ length: 25 }, (_, i) => [Math.floor(i / 5), i % 5]),
  indices: Array.from({ length: 25 }, (_, i) => i),
};

const TWO_LINES_DEF = {
  label: 'Two Lines',
  patternId: 'TWO_LINES',
  patternName: 'Two Lines',
  coords: Array.from(
    new Map(
      [...WINNING_LINES[0].coords, ...WINNING_LINES[1].coords].map(([r, c]) => [`${r}-${c}`, [r, c]])
    ).values()
  ),
  indices: Array.from(new Set([...WINNING_LINES[0].indices, ...WINNING_LINES[1].indices])),
};

const SINGLE_LINE_FALLBACK = {
  ...WINNING_LINES[0],
  patternId: 'ANY_LINE',
  patternName: 'Single Line',
  label: `Single Line · ${WINNING_LINES[0].label}`,
};

function buildIsCellMarked(markedCells) {
  const isBooleanMask =
    Array.isArray(markedCells) &&
    markedCells.length === 25 &&
    markedCells.every((v) => typeof v === 'boolean');

  return (index) => {
    if (index === FREE_CELL_INDEX) return true;
    if (markedCells instanceof Set) return markedCells.has(index);
    if (isBooleanMask) return markedCells[index];
    if (Array.isArray(markedCells)) return markedCells.includes(index);
    return false;
  };
}

function evaluateMarkedPatterns(markedCells, isBot = false) {
  const isMarked = buildIsCellMarked(markedCells);
  const completedLines = WINNING_LINES.filter((line) => line.indices.every(isMarked));
  const completedLinesCount = completedLines.length;

  if (isBot) {
    if (completedLinesCount < 2) {
      return {
        matched: false,
        patternId: null,
        patternName: null,
        label: null,
        coords: [],
        indices: [],
        completedLinesCount,
      };
    }
    const chosen = completedLines.slice(0, 2);
    const coordMap = new Map();
    const indexSet = new Set();
    for (const line of chosen) {
      line.coords.forEach(([r, c]) => coordMap.set(`${r}-${c}`, [r, c]));
      line.indices.forEach((idx) => indexSet.add(idx));
    }
    return {
      matched: true,
      patternId: 'TWO_LINES',
      patternName: 'Two Lines',
      label: `Two Lines · ${chosen[0].label} + ${chosen[1].label}`,
      coords: Array.from(coordMap.values()),
      indices: Array.from(indexSet),
      completedLinesCount,
    };
  }

  if (FULL_HOUSE_DEF.indices.every(isMarked)) {
    return {
      matched: true,
      patternId: 'FULL_HOUSE',
      patternName: 'Full House',
      label: 'Full House',
      coords: FULL_HOUSE_DEF.coords,
      indices: FULL_HOUSE_DEF.indices,
      completedLinesCount,
    };
  }

  if (X_PATTERN_DEF.indices.every(isMarked)) {
    return {
      matched: true,
      patternId: 'X_PATTERN',
      patternName: 'X-Pattern',
      label: 'X-Pattern',
      coords: X_PATTERN_DEF.coords,
      indices: X_PATTERN_DEF.indices,
      completedLinesCount,
    };
  }

  if (completedLinesCount >= 2) {
    const chosen = completedLines.slice(0, 2);
    const coordMap = new Map();
    const indexSet = new Set();
    for (const line of chosen) {
      line.coords.forEach(([r, c]) => coordMap.set(`${r}-${c}`, [r, c]));
      line.indices.forEach((idx) => indexSet.add(idx));
    }
    return {
      matched: true,
      patternId: 'TWO_LINES',
      patternName: 'Two Lines',
      label: `Two Lines · ${chosen[0].label} + ${chosen[1].label}`,
      coords: Array.from(coordMap.values()),
      indices: Array.from(indexSet),
      completedLinesCount,
    };
  }

  if (FOUR_CORNERS_DEF.indices.every(isMarked)) {
    return {
      matched: true,
      patternId: 'FOUR_CORNERS',
      patternName: 'Four Corners',
      label: 'Four Corners',
      coords: FOUR_CORNERS_DEF.coords,
      indices: FOUR_CORNERS_DEF.indices,
      completedLinesCount,
    };
  }

  if (completedLinesCount >= 1) {
    const line = completedLines[0];
    return {
      matched: true,
      patternId: 'ANY_LINE',
      patternName: 'Single Line',
      label: `Single Line · ${line.label}`,
      coords: line.coords,
      indices: line.indices,
      completedLinesCount,
    };
  }

  return {
    matched: false,
    patternId: null,
    patternName: null,
    label: null,
    coords: [],
    indices: [],
    completedLinesCount,
  };
}

function checkBingoPattern(markedCells, isBot = false) {
  return evaluateMarkedPatterns(markedCells, Boolean(isBot)).matched;
}

function getMarkedCellIndices(grid, calledSet, markedSet = null, calledNumbersList = null) {
  const markedIndices = new Set();
  const hasCalledArray = Array.isArray(calledNumbersList);
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const idx = r * 5 + c;
      const val = grid[r][c];
      if (idx === FREE_CELL_INDEX && val === 'FREE') {
        markedIndices.add(idx);
        continue;
      }
      const isCalled =
        typeof val === 'number' &&
        calledSet.has(val) &&
        (!hasCalledArray || calledNumbersList.includes(val));
      if (isCalled && (!markedSet || markedSet.has(val))) {
        markedIndices.add(idx);
      }
    }
  }
  return markedIndices;
}

function resolveVerifiedMarkedIndices(grid, calledSet, markedCells) {
  const calledIndices = getMarkedCellIndices(grid, calledSet, null, null);
  if (markedCells === null || markedCells === undefined) {
    return { verifiedIndices: calledIndices, calledIndices };
  }

  const verifiedIndices = new Set([FREE_CELL_INDEX]);

  if (
    Array.isArray(markedCells) &&
    markedCells.length === 25 &&
    markedCells.every((v) => typeof v === 'boolean')
  ) {
    for (let idx = 0; idx < 25; idx++) {
      if (markedCells[idx] && calledIndices.has(idx)) {
        verifiedIndices.add(idx);
      }
    }
    return { verifiedIndices, calledIndices };
  }

  const rawItems =
    markedCells instanceof Set
      ? Array.from(markedCells)
      : Array.isArray(markedCells)
        ? markedCells
        : [];
  const looksLikeCardValues = rawItems.some(
    (v) => v === 'FREE' || v === '*' || (typeof v === 'number' && v >= 25)
  );

  if (looksLikeCardValues) {
    const valSet = new Set(rawItems);
    for (let r = 0; r < 5; r++) {
      for (let c = 0; c < 5; c++) {
        const idx = r * 5 + c;
        const val = grid[r][c];
        if (idx === FREE_CELL_INDEX && val === 'FREE') {
          verifiedIndices.add(idx);
        } else if (typeof val === 'number' && valSet.has(val) && calledSet.has(val)) {
          verifiedIndices.add(idx);
        }
      }
    }
  } else {
    const idxSet = new Set(
      rawItems.filter((v) => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 25)
    );
    for (const idx of idxSet) {
      if (calledIndices.has(idx)) {
        verifiedIndices.add(idx);
      }
    }
  }

  return { verifiedIndices, calledIndices };
}

function validateBingoClaim({ cartellaId, markedCells = null, calledNumbers = [], isBot = false }) {
  if (!Number.isInteger(cartellaId) || cartellaId < 1 || cartellaId > TOTAL_CARTELLAS) {
    return {
      valid: false,
      isValid: false,
      patternId: null,
      patternName: null,
      winningLine: null,
      unmarkedCalledLine: null,
      completedLinesCount: 0,
    };
  }

  const grid = getCartellaGrid(cartellaId);
  const calledSet = calledNumbers instanceof Set ? calledNumbers : new Set(calledNumbers || []);
  const { verifiedIndices, calledIndices } = resolveVerifiedMarkedIndices(
    grid,
    calledSet,
    markedCells
  );

  const isPatternComplete = checkBingoPattern(verifiedIndices, Boolean(isBot));
  const evaluation = evaluateMarkedPatterns(verifiedIndices, Boolean(isBot));

  if (isPatternComplete && evaluation.matched) {
    const winningLine = {
      label: evaluation.label,
      patternId: evaluation.patternId,
      patternName: evaluation.patternName,
      coords: evaluation.coords,
      indices: evaluation.indices,
    };
    return {
      valid: true,
      isValid: true,
      patternId: evaluation.patternId,
      patternName: evaluation.patternName,
      winningLine,
      unmarkedCalledLine: null,
      completedLinesCount: evaluation.completedLinesCount,
    };
  }

  const calledEvaluation = evaluateMarkedPatterns(calledIndices, Boolean(isBot));
  const unmarkedCalledLine = calledEvaluation.matched
    ? {
        label: calledEvaluation.label,
        patternId: calledEvaluation.patternId,
        patternName: calledEvaluation.patternName,
        coords: calledEvaluation.coords,
        indices: calledEvaluation.indices,
      }
    : null;

  return {
    valid: false,
    isValid: false,
    patternId: null,
    patternName: null,
    winningLine: null,
    unmarkedCalledLine,
    completedLinesCount: evaluation.completedLinesCount,
  };
}

/* --------------------------------------------------------------------------
   Web Audio API Synthesized Sound Effects
   -------------------------------------------------------------------------- */

let audioCtx = null;

function ensureAudioContext() {
  try {
    const AudioContextCtor =
      window.AudioContext || /** @type {typeof AudioContext | undefined} */ (window.webkitAudioContext);
    if (!AudioContextCtor) return null;
    if (!audioCtx) {
      audioCtx = new AudioContextCtor();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function unlockAudioContext() {
  ensureAudioContext();
}

function playSound(type) {
  if (!state.profile.soundEnabled) return;
  try {
    const ctx = ensureAudioContext();
    if (!ctx) return;

    const now = ctx.currentTime;

    const triggerNote = (
      freq,
      startOffset,
      duration,
      gainPeak = 0.08,
      wave = 'sine',
      endFreq = null
    ) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = wave;
      osc.frequency.setValueAtTime(freq, now + startOffset);
      if (endFreq !== null) {
        osc.frequency.exponentialRampToValueAtTime(endFreq, now + startOffset + duration);
      }
      gain.gain.setValueAtTime(0.0001, now + startOffset);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + startOffset + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + startOffset + duration);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + startOffset);
      osc.stop(now + startOffset + duration + 0.02);
    };

    if (type === 'ball') {
      // Crisp ball-draw chime
      triggerNote(660, 0, 0.14, 0.07, 'triangle');
      triggerNote(880, 0.06, 0.18, 0.055, 'sine');
    } else if (type === 'daub') {
      // Soft tactile mark pop
      triggerNote(520, 0, 0.075, 0.045, 'sine', 640);
    } else if (type === 'place') {
      // Cartella lock confirmation
      triggerNote(440, 0, 0.12, 0.07, 'triangle');
      triggerNote(587.33, 0.08, 0.18, 0.08, 'triangle');
    } else if (type === 'win') {
      // Celebration BINGO fanfare
      triggerNote(523.25, 0, 0.2, 0.085, 'triangle');
      triggerNote(659.25, 0.09, 0.2, 0.085, 'triangle');
      triggerNote(783.99, 0.18, 0.22, 0.09, 'triangle');
      triggerNote(1046.5, 0.28, 0.48, 0.11, 'sine');
      triggerNote(523.25, 0.28, 0.45, 0.05, 'sine');
    } else if (type === 'error') {
      // Gentle alert double-tone on invalid BINGO claim
      triggerNote(240, 0, 0.11, 0.055, 'triangle');
      triggerNote(180, 0.1, 0.14, 0.055, 'triangle');
    }
  } catch {
    // Ignore audio errors on restricted devices
  }
}

/* --------------------------------------------------------------------------
   Voice Ball Callout (Web Speech API)
   -------------------------------------------------------------------------- */

function cancelSpeechCallout() {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    try {
      window.speechSynthesis.cancel();
    } catch {
      // Ignore speech synthesis errors on restricted devices
    }
  }
}

function speakBallCallout(num) {
  if (!state.profile.voiceEnabled) return;
  if (runtime.activeTab !== 'game' || runtime.gameScreen !== 'room') return;
  if (
    typeof window === 'undefined' ||
    !('speechSynthesis' in window) ||
    typeof SpeechSynthesisUtterance === 'undefined'
  ) {
    return;
  }

  try {
    window.speechSynthesis.cancel();
    const letter = getBallLetter(num);
    const utterance = new SpeechSynthesisUtterance(`${letter} ${num}`);
    utterance.lang = 'en-US';
    utterance.rate = 0.96;
    utterance.pitch = 1.0;
    utterance.volume = 0.92;
    window.speechSynthesis.speak(utterance);
  } catch {
    // Ignore speech synthesis errors
  }
}

/* --------------------------------------------------------------------------
   Persisted State & Defaults
   -------------------------------------------------------------------------- */

function getAvatarGlyph(name, avatarIcon) {
  if (avatarIcon && avatarIcon !== 'initial') {
    return avatarIcon;
  }
  return (name || 'Y').trim().charAt(0).toUpperCase() || 'Y';
}

function getDefaultWebSocketUrl() {
  if (
    typeof window !== 'undefined' &&
    window.location &&
    /^https?:/i.test(window.location.protocol)
  ) {
    return `${window.location.origin.replace(/^http/i, 'ws')}/ws`;
  }
  return 'ws://localhost:3000/ws';
}

function isStaleOrInvalidWsUrlForOrigin(wsUrl) {
  if (!isValidWebSocketUrl(wsUrl)) return true;
  try {
    const parsed = new URL(wsUrl.trim());
    const hostLower = parsed.hostname.toLowerCase();
    if (/^ais-dev-.*\.run\.app$/i.test(hostLower)) {
      return true;
    }
    if (
      typeof window !== 'undefined' &&
      window.location &&
      window.location.protocol === 'https:'
    ) {
      if (parsed.protocol !== 'wss:') return true;
      if (
        hostLower === 'localhost' ||
        hostLower === '127.0.0.1' ||
        hostLower === '0.0.0.0' ||
        hostLower.endsWith('.local')
      ) {
        return true;
      }
    }
  } catch {
    return true;
  }
  return false;
}

function createDefaultPersistedState() {
  return {
    walletBalance: 100,
    selectedStake: 10,
    profile: {
      name: telegramInitialProfile ? telegramInitialProfile.displayName : 'You',
      playerId: PEER_ID,
      telegramId: telegramInitialProfile ? telegramInitialProfile.telegramId : null,
      customNameEdited: false,
      avatarColor: '#10b981',
      avatarIcon: 'initial',
      voiceEnabled: true,
      soundEnabled: true,
      autoDaubDefault: false,
      wsUrl: getDefaultWebSocketUrl(),
      wsCustomOverride: false,
      wsAutoConnect: true,
    },
    history: [],
    transactions: [
      {
        id: 'init-1',
        txType: 'DEPOSIT',
        direction: 'credit',
        label: 'Welcome Wallet Balance',
        amount: 100,
        balanceAfter: 100,
        timestamp: Date.now(),
      },
    ],
    leaderboard: {
      You: { name: 'You', wins: 0, bestStreak: 0, currentStreak: 0, totalWon: 0 },
    },
    appliedGrantIds: [],
  };
}

function normalizeTransactionsList(rawList, fallbackBalance) {
  if (!Array.isArray(rawList) || rawList.length === 0) return null;
  return rawList.map((tx) => {
    const direction = tx.direction || (tx.type === 'debit' ? 'debit' : 'credit');
    let txType = tx.txType;
    if (!txType) {
      const lbl = String(tx.label || '').toLowerCase();
      if (lbl.includes('stake')) txType = 'STAKE';
      else if (lbl.includes('refund')) txType = 'REFUND';
      else if (lbl.includes('derash') || lbl.includes('win')) txType = 'DERASH_WIN';
      else if (lbl.includes('withdraw')) txType = 'WITHDRAW';
      else if (lbl.includes('deposit')) txType = 'DEPOSIT';
      else txType = 'TOPUP';
    }
    return {
      id: tx.id || `tx-${Date.now()}`,
      txType,
      direction,
      label: tx.label || txType,
      amount: Number(tx.amount) || 0,
      balanceAfter:
        typeof tx.balanceAfter === 'number' ? tx.balanceAfter : fallbackBalance,
      timestamp: tx.timestamp || Date.now(),
    };
  });
}

function loadState() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultPersistedState();
    const parsed = JSON.parse(raw);
    const defaults = createDefaultPersistedState();
    const resolvedBalance =
      typeof parsed.walletBalance === 'number' ? parsed.walletBalance : defaults.walletBalance;
    const normalizedTx =
      normalizeTransactionsList(parsed.transactions, resolvedBalance) ||
      normalizeTransactionsList(parsed.ledger, resolvedBalance) ||
      defaults.transactions;

    const mergedProfile = { ...defaults.profile, ...(parsed.profile || {}) };
    const defaultWsUrl = getDefaultWebSocketUrl();
    const hasCustomOverride = parsed.profile?.wsCustomOverride === true;
    if (
      !mergedProfile.wsUrl ||
      !hasCustomOverride ||
      isStaleOrInvalidWsUrlForOrigin(mergedProfile.wsUrl)
    ) {
      mergedProfile.wsUrl = defaultWsUrl;
      mergedProfile.wsCustomOverride = false;
    } else {
      mergedProfile.wsCustomOverride = true;
    }
    if (typeof parsed.profile?.wsAutoConnect !== 'boolean') {
      mergedProfile.wsAutoConnect = true;
    }
    if (telegramInitialProfile) {
      mergedProfile.playerId = telegramInitialProfile.playerId;
      const shouldAutoPopulate =
        !parsed.profile?.customNameEdited ||
        parsed.profile?.telegramId !== telegramInitialProfile.telegramId ||
        !mergedProfile.name ||
        mergedProfile.name === 'You';
      if (shouldAutoPopulate) {
        mergedProfile.name = telegramInitialProfile.displayName;
        mergedProfile.customNameEdited = false;
      }
      mergedProfile.telegramId = telegramInitialProfile.telegramId;
    } else if (!mergedProfile.playerId) {
      mergedProfile.playerId = PEER_ID;
    }

    return {
      ...defaults,
      ...parsed,
      walletBalance: resolvedBalance,
      transactions: normalizedTx,
      profile: mergedProfile,
      leaderboard: { ...defaults.leaderboard, ...(parsed.leaderboard || {}) },
    };
  } catch {
    return createDefaultPersistedState();
  }
}

let state = loadState();

function syncPersistedStateFromStorage() {
  const latest = loadState();
  state.walletBalance = latest.walletBalance;
  state.history = latest.history;
  state.transactions = latest.transactions;
  state.leaderboard = latest.leaderboard;
}

function recordWalletTransaction({ txType, direction, label, amount, balanceAfter }) {
  state.transactions.unshift({
    id: `${String(txType).toLowerCase()}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    txType,
    direction,
    label,
    amount,
    balanceAfter,
    timestamp: Date.now(),
  });
  state.transactions = state.transactions.slice(0, 50);
}

function saveState() {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage full or unavailable
  }
}

/* --------------------------------------------------------------------------
   Transient Runtime & Shared Multiplayer Room State
   -------------------------------------------------------------------------- */

const runtime = {
  activeTab: 'game', // 'game' | 'scores' | 'history' | 'wallet' | 'profile'
  gameScreen: 'landing', // 'landing' | 'room'
  inRoom: false,
  historyFilter: 'all',
  walletMode: 'deposit', // 'deposit' | 'withdraw'
  paymentMethod: 'telebirr', // 'telebirr' | 'cbe' | 'cbe_birr' | 'awash'
  showMasterBoard: false,
  showLivePatternsLegend: false,
  winnerBoardSnapshot: null,
  searchQuery: '',

  leaderId: null,
  leaderHeartbeatAt: 0,
  lastLeaseSaveAt: 0,
  lastReactionAt: 0,

  room: {
    roomNumber: 104,
    phase: 'INTERMISSION', // 'INTERMISSION' | 'LIVE'
    intermissionRemaining: INTERMISSION_SECONDS,
    intermissionEndsAt: Date.now() + INTERMISSION_SECONDS * 1000,
    lastCrowdJoinAt: 0,
    previewCartellaId: 1,
    userCartellaId: null,
    userStakePaid: 0,
    crowdTakenIds: new Set(), // Anonymous room occupancy (never wins)
    peerCards: new Map(), // peerId -> { cartellaId, stake } (real human peers)
    takenCartellas: new Set(), // Union of crowdTakenIds + other peers' cards
    drawDeck: [],
    calledNumbers: [],
    calledSet: new Set(),
    userMarked: new Set(['FREE']),
    autoDaub: state.profile.autoDaubDefault,
    nextDrawAt: 0,
    autoDrawSecondsLeft: '3.5',
    winningLineCoords: null,
    roundConcluded: false,
    lastWinner: null,
    serverPlayersCount: null,
    serverDerashPool: null,
    pendingLock: null,
  },
};

/* --------------------------------------------------------------------------
   DOM References
   -------------------------------------------------------------------------- */

const els = {
  brandHomeBtn: document.getElementById('brandHomeBtn'),
  installAppBtn: document.getElementById('installAppBtn'),
  openSettingsBtn: document.getElementById('openSettingsBtn'),
  closeSettingsBtn: document.getElementById('closeSettingsBtn'),
  settingsModal: document.getElementById('settingsModal'),
  settingsVoiceToggle: document.getElementById('settingsVoiceToggle'),
  settingsSoundToggle: document.getElementById('settingsSoundToggle'),
  settingsAutoDaubToggle: document.getElementById('settingsAutoDaubToggle'),
  settingsInstallRow: document.getElementById('settingsInstallRow'),
  settingsInstallDesc: document.getElementById('settingsInstallDesc'),
  settingsInstallBtn: document.getElementById('settingsInstallBtn'),
  settingsConnectionPill: document.getElementById('settingsConnectionPill'),
  settingsWsStatusText: document.getElementById('settingsWsStatusText'),
  settingsWsForm: document.getElementById('settingsWsForm'),
  settingsWsUrlInput: document.getElementById('settingsWsUrlInput'),
  settingsWsSaveBtn: document.getElementById('settingsWsSaveBtn'),
  settingsWalletBalance: document.getElementById('settingsWalletBalance'),
  settingsTopUpBtns: Array.from(document.querySelectorAll('[data-settings-topup]')),
  iosInstallModal: document.getElementById('iosInstallModal'),
  closeIosInstallBtn: document.getElementById('closeIosInstallBtn'),
  openRulesBtn: document.getElementById('openRulesBtn'),
  closeRulesBtn: document.getElementById('closeRulesBtn'),
  rulesModal: document.getElementById('rulesModal'),
  rulesPatternShapesStrip: document.getElementById('rulesPatternShapesStrip'),

  // Tabs
  navItems: Array.from(document.querySelectorAll('.bottom-nav-item')),
  tabPanels: {
    game: document.getElementById('panel-game'),
    scores: document.getElementById('panel-scores'),
    history: document.getElementById('panel-history'),
    wallet: document.getElementById('panel-wallet'),
    profile: document.getElementById('panel-profile'),
  },

  // Lobby
  lobbyView: document.getElementById('lobbyView'),
  stakeChips: Array.from(document.querySelectorAll('.stake-chip')),
  playCtaBtn: document.getElementById('playCtaBtn'),
  lobbyWalletBalance: document.getElementById('lobbyWalletBalance'),
  lobbyRoomNumber: document.getElementById('lobbyRoomNumber'),
  lobbyRoomPhase: document.getElementById('lobbyRoomPhase'),
  lobbyRoomTimer: document.getElementById('lobbyRoomTimer'),
  lobbyRoomPlayers: document.getElementById('lobbyRoomPlayers'),
  lobbyRoomDerash: document.getElementById('lobbyRoomDerash'),

  // Room Shared Header
  roomView: document.getElementById('roomView'),
  backToLobbyBtn: document.getElementById('backToLobbyBtn'),
  refreshRoomBtn: document.getElementById('refreshRoomBtn'),
  roomConnectionPill: document.getElementById('roomConnectionPill'),
  roomCapacityBadge: document.getElementById('roomCapacityBadge'),
  roomPlayersStat: document.getElementById('roomPlayersStat'),
  roomDerashStat: document.getElementById('roomDerashStat'),
  roomStakeBadge: document.getElementById('roomStakeBadge'),
  roomWalletBadge: document.getElementById('roomWalletBadge'),
  roomPhaseIndicator: document.getElementById('roomPhaseIndicator'),
  roomPhaseLabel: document.getElementById('roomPhaseLabel'),
  roomTimerDisplay: document.getElementById('roomTimerDisplay'),
  winnerShowcaseBanner: document.getElementById('winnerShowcaseBanner'),
  winnerShowcaseText: document.getElementById('winnerShowcaseText'),

  // Intermission Arena
  intermissionArena: document.getElementById('intermissionArena'),
  roomPotSummary: document.getElementById('roomPotSummary'),
  cartellaSearchInput: document.getElementById('cartellaSearchInput'),
  clearSearchBtn: document.getElementById('clearSearchBtn'),
  randomPreviewBtn: document.getElementById('randomPreviewBtn'),
  cartellaNumberGrid: document.getElementById('cartellaNumberGrid'),
  previewCartellaId: document.getElementById('previewCartellaId'),
  previewStatusText: document.getElementById('previewStatusText'),
  previewBingoGrid: document.getElementById('previewBingoGrid'),
  placeCartellaBtn: document.getElementById('placeCartellaBtn'),
  inlineTopUpBtn: document.getElementById('inlineTopUpBtn'),
  lockedRoundNotice: document.getElementById('lockedRoundNotice'),

  // Live Arena & Quick Reactions
  liveArena: document.getElementById('liveArena'),
  liveDerashValue: document.getElementById('liveDerashValue'),
  livePlayersHeaderValue: document.getElementById('livePlayersHeaderValue'),
  liveHeaderCartellaId: document.getElementById('liveHeaderCartellaId'),
  livePatternsToggleBtn: document.getElementById('livePatternsToggleBtn'),
  livePatternBadge: document.getElementById('livePatternBadge'),
  livePatternsLegend: document.getElementById('livePatternsLegend'),
  livePatternShapesStrip: document.getElementById('livePatternShapesStrip'),
  latestBallVisual: document.getElementById('latestBallVisual'),
  latestBallLetter: document.getElementById('latestBallLetter'),
  latestBallNumber: document.getElementById('latestBallNumber'),
  latestBallLabel: document.getElementById('latestBallLabel'),
  ballsDrawnCount: document.getElementById('ballsDrawnCount'),
  nextDrawCountdown: document.getElementById('nextDrawCountdown'),
  toggleMasterBoardBtn: document.getElementById('toggleMasterBoardBtn'),
  recentBallsStrip: document.getElementById('recentBallsStrip'),
  masterBoardGrid: document.getElementById('masterBoardGrid'),
  liveCartellaId: document.getElementById('liveCartellaId'),
  liveCardSubtitle: document.getElementById('liveCardSubtitle'),
  liveAutoDaubBtn: document.getElementById('liveAutoDaubBtn'),
  spectatorBanner: document.getElementById('spectatorBanner'),
  liveBingoGrid: document.getElementById('liveBingoGrid'),
  claimBingoBtn: document.getElementById('claimBingoBtn'),
  reactionBtns: Array.from(document.querySelectorAll('[data-reaction]')),
  reactionStage: document.getElementById('reactionStage'),

  // Winner Modal
  winnerModal: document.getElementById('winnerModal'),
  winnerKicker: document.getElementById('winnerKicker'),
  winnerModalTitle: document.getElementById('winnerModalTitle'),
  winnerSubtitle: document.getElementById('winnerSubtitle'),
  winnerPatternBadge: document.getElementById('winnerPatternBadge'),
  winnerPatternValue: document.getElementById('winnerPatternValue'),
  winnerPrizeValue: document.getElementById('winnerPrizeValue'),
  winnerCardMini: document.getElementById('winnerCardMini'),
  winnerNextCountdown: document.getElementById('winnerNextCountdown'),
  closeWinnerModalBtn: document.getElementById('closeWinnerModalBtn'),

  // Secondary Tabs
  userScoreSummary: document.getElementById('userScoreSummary'),
  scoresTableBody: document.getElementById('scoresTableBody'),
  historyFilterBtns: Array.from(document.querySelectorAll('[data-history-filter]')),
  historyList: document.getElementById('historyList'),
  historyLedgerList: document.getElementById('historyLedgerList'),
  walletTabBalance: document.getElementById('walletTabBalance'),
  walletShortcutBtns: Array.from(document.querySelectorAll('[data-wallet-shortcut]')),
  transferModeBtns: Array.from(document.querySelectorAll('[data-transfer-mode]')),
  paymentMethodBtns: Array.from(document.querySelectorAll('[data-payment-method]')),
  transferMethodGuide: document.getElementById('transferMethodGuide'),
  walletTransferForm: document.getElementById('walletTransferForm'),
  amountPresetBtns: Array.from(document.querySelectorAll('[data-transfer-amount]')),
  transferAmountInput: document.getElementById('transferAmountInput'),
  transferAccountLabel: document.getElementById('transferAccountLabel'),
  transferAccountInput: document.getElementById('transferAccountInput'),
  transferReferenceLabel: document.getElementById('transferReferenceLabel'),
  transferReferenceInput: document.getElementById('transferReferenceInput'),
  submitTransferBtn: document.getElementById('submitTransferBtn'),
  walletLedgerList: document.getElementById('walletLedgerList'),
  profileAvatarPreview: document.getElementById('profileAvatarPreview'),
  profileNameHeading: document.getElementById('profileNameHeading'),
  profileStatsLine: document.getElementById('profileStatsLine'),
  profilePlayerIdBadge: document.getElementById('profilePlayerIdBadge'),
  profileForm: document.getElementById('profileForm'),
  playerNameInput: document.getElementById('playerNameInput'),
  avatarIconBtns: Array.from(document.querySelectorAll('#avatarIconPicker .avatar-icon-btn')),
  avatarColorDots: Array.from(document.querySelectorAll('#avatarColorPicker .color-dot')),
  profileCareerStats: document.getElementById('profileCareerStats'),
  voicePrefToggle: document.getElementById('voicePrefToggle'),
  soundPrefToggle: document.getElementById('soundPrefToggle'),
  autoDaubPrefToggle: document.getElementById('autoDaubPrefToggle'),
  profileConnectionPill: document.getElementById('profileConnectionPill'),
  profileWsStatusText: document.getElementById('profileWsStatusText'),
  profileWsForm: document.getElementById('profileWsForm'),
  profileWsUrlInput: document.getElementById('profileWsUrlInput'),
  profileWsSaveBtn: document.getElementById('profileWsSaveBtn'),
  resetDataBtn: document.getElementById('resetDataBtn'),

  offlineBanner: document.getElementById('offlineBanner'),
  toastRegion: document.getElementById('toastRegion'),
};

/* --------------------------------------------------------------------------
   Toast Feedback
   -------------------------------------------------------------------------- */

function showToast(message, variant = 'info') {
  const item = document.createElement('div');
  item.className = `toast-item${variant === 'error' ? ' is-error' : variant === 'success' ? ' is-success' : ''}`;
  item.textContent = message;
  els.toastRegion.appendChild(item);
  setTimeout(() => {
    item.remove();
  }, 2800);
}

/* --------------------------------------------------------------------------
   Live Quick Reactions (Anonymous Floating Bubbles)
   -------------------------------------------------------------------------- */

function spawnReactionBubble(reaction) {
  if (!els.reactionStage || !reaction) return;
  if (runtime.activeTab !== 'game' || runtime.gameScreen !== 'room') return;

  // Keep active floating bubble count bounded
  while (els.reactionStage.children.length >= 12) {
    els.reactionStage.firstElementChild?.remove();
  }

  const bubble = document.createElement('div');
  bubble.className = 'floating-reaction';
  bubble.textContent = String(reaction).slice(0, 24);
  const leftPercent = 18 + Math.random() * 64;
  bubble.style.left = `${leftPercent.toFixed(1)}%`;
  els.reactionStage.appendChild(bubble);

  setTimeout(() => {
    bubble.remove();
  }, 1750);
}

function sendQuickReaction(reaction) {
  const now = Date.now();
  if (now - runtime.lastReactionAt < 350) return;
  runtime.lastReactionAt = now;

  spawnReactionBubble(reaction);
  playSound('daub');
  roomTransport.send('REACTION', {
    roomNumber: runtime.room.roomNumber,
    reaction,
  });
}

/* --------------------------------------------------------------------------
   Real-Time Multiplayer Room Transport (WebSocket + BroadcastChannel)
   -------------------------------------------------------------------------- */

function isValidWebSocketUrl(url) {
  if (!url || typeof url !== 'string') return false;
  return /^wss?:\/\/[^\s/$.?#].[^\s]*$/i.test(url.trim());
}

class MultiplayerTransport {
  constructor({ channelName, wsUrl = '', onMessage = null, onStatusChange = null }) {
    this.channelName = channelName;
    this.wsUrl = typeof wsUrl === 'string' ? wsUrl.trim() : '';
    this.onMessage = onMessage;
    this.onStatusChange = onStatusChange;

    this.handlers = new Map();
    this.channel = null;
    this.socket = null;
    this.reconnectTimer = null;
    this.reconnectAttempts = 0;
    this.manuallyClosed = false;
    this.status = 'local'; // 'local' | 'connecting' | 'connected' | 'reconnecting'
    this.msgSeq = 0;
    this.pendingQueue = [];
    this.seenMessageIds = new Set();
  }

  on(eventType, handler) {
    if (eventType && typeof handler === 'function') {
      this.handlers.set(eventType, handler);
    }
    return this;
  }

  registerHandlers(handlerMap) {
    if (!handlerMap || typeof handlerMap !== 'object') return this;
    Object.entries(handlerMap).forEach(([eventType, handler]) => {
      this.on(eventType, handler);
    });
    return this;
  }

  _setStatus(nextStatus) {
    if (this.status === nextStatus) return;
    this.status = nextStatus;
    if (typeof this.onStatusChange === 'function') {
      this.onStatusChange(nextStatus);
    }
  }

  _handleIncoming(msg) {
    if (!msg || msg.senderId === PEER_ID) return;
    if (msg.msgId) {
      if (this.seenMessageIds.has(msg.msgId)) return;
      this.seenMessageIds.add(msg.msgId);
      if (this.seenMessageIds.size > 400) {
        const firstKey = this.seenMessageIds.values().next().value;
        if (firstKey !== undefined) this.seenMessageIds.delete(firstKey);
      }
    }
    const handler = this.handlers.get(msg.type);
    if (handler) {
      handler(msg.payload, msg);
      return;
    }
    if (typeof this.onMessage === 'function') {
      this.onMessage(msg);
    }
  }

  _clearReconnectTimer() {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  _closeSocketOnly() {
    this._clearReconnectTimer();
    if (this.socket) {
      try {
        this.socket.onopen = null;
        this.socket.onmessage = null;
        this.socket.onerror = null;
        this.socket.onclose = null;
        this.socket.close();
      } catch {
        // Ignore close error
      }
      this.socket = null;
    }
  }

  _scheduleReconnect() {
    if (this.manuallyClosed || !isValidWebSocketUrl(this.wsUrl)) {
      this._setStatus('local');
      return;
    }
    this._clearReconnectTimer();
    const delay = Math.min(15000, Math.round(1500 * Math.pow(1.6, this.reconnectAttempts)));
    this.reconnectAttempts += 1;
    this._setStatus('reconnecting');
    this.reconnectTimer = setTimeout(() => {
      this._connectWebSocket();
    }, delay);
  }

  _flushPendingQueue() {
    if (!this.socket || this.socket.readyState !== WebSocket.OPEN) return;
    while (this.pendingQueue.length > 0) {
      const serialized = this.pendingQueue.shift();
      try {
        this.socket.send(serialized);
      } catch {
        break;
      }
    }
  }

  _connectWebSocket() {
    this._closeSocketOnly();
    if (!isValidWebSocketUrl(this.wsUrl) || typeof WebSocket === 'undefined') {
      this._setStatus('local');
      return;
    }

    this._setStatus('connecting');
    try {
      const ws = new WebSocket(this.wsUrl);
      this.socket = ws;

      ws.onopen = () => {
        if (this.socket !== ws) return;
        this.reconnectAttempts = 0;
        this._setStatus('connected');
        this._flushPendingQueue();
        this.send('HELLO', {
          playerId: PEER_ID,
          playerName: typeof state !== 'undefined' && state?.profile?.name ? state.profile.name : 'Player',
          username: telegramInitialProfile?.username || '',
        });
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data);
          this._handleIncoming(msg);
        } catch {
          // Ignore malformed socket message
        }
      };

      ws.onerror = () => {
        // Error handler delegates cleanup/backoff to onclose
      };

      ws.onclose = () => {
        if (this.socket !== ws) return;
        this.socket = null;
        this._scheduleReconnect();
      };
    } catch {
      this.socket = null;
      this._scheduleReconnect();
    }
  }

  connect() {
    this.manuallyClosed = false;
    if (!this.channel && typeof BroadcastChannel !== 'undefined') {
      this.channel = new BroadcastChannel(this.channelName);
      this.channel.onmessage = (event) => {
        if (this.status === 'connected') return;
        this._handleIncoming(event.data);
      };
    }
    this._connectWebSocket();
  }

  setWsUrl(nextUrl) {
    const cleaned = typeof nextUrl === 'string' ? nextUrl.trim() : '';
    this.wsUrl = cleaned;
    this.reconnectAttempts = 0;
    this.pendingQueue = [];
    if (!cleaned) {
      this.manuallyClosed = true;
      this._closeSocketOnly();
      this._setStatus('local');
      return;
    }
    this.manuallyClosed = false;
    this._connectWebSocket();
  }

  getStatus() {
    return this.status;
  }

  send(type, payload = {}) {
    this.msgSeq += 1;
    const packet = {
      type,
      payload,
      senderId: PEER_ID,
      msgId: `${PEER_ID}-${this.msgSeq}-${Date.now()}`,
      sentAt: Date.now(),
    };

    if (this.channel && this.status !== 'connected') {
      try {
        this.channel.postMessage(packet);
      } catch {
        // Ignore closed channel
      }
    }

    if (isValidWebSocketUrl(this.wsUrl)) {
      const serialized = JSON.stringify(packet);
      if (this.socket && this.socket.readyState === WebSocket.OPEN) {
        try {
          this.socket.send(serialized);
        } catch {
          // Queue fallback handled below on disconnect
        }
      } else if (this.status === 'connecting' || this.status === 'reconnecting') {
        this.pendingQueue.push(serialized);
        if (this.pendingQueue.length > 25) {
          this.pendingQueue.shift();
        }
      }
    }
  }

  disconnect() {
    this.manuallyClosed = true;
    this._closeSocketOnly();
    this.pendingQueue = [];
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    this._setStatus('local');
  }
}

const initialWsUrl =
  state.profile.wsAutoConnect === false
    ? ''
    : (typeof window !== 'undefined' && window.DIL_BINGO_WS_URL) ||
      state.profile.wsUrl ||
      getDefaultWebSocketUrl();

function isAuthoritativeServerMode() {
  return roomTransport.getStatus() === 'connected';
}

function ensureLocalFallbackDeck() {
  const r = runtime.room;
  if (r.phase !== 'LIVE' || r.drawDeck.length > 0) return;
  const remaining = [];
  for (let n = 1; n <= 75; n++) {
    if (!r.calledSet.has(n)) remaining.push(n);
  }
  for (let i = remaining.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [remaining[i], remaining[j]] = [remaining[j], remaining[i]];
  }
  r.drawDeck = remaining;
  if (!r.nextDrawAt || r.nextDrawAt < Date.now()) {
    r.nextDrawAt = Date.now() + AUTO_DRAW_MS;
  }
}

const roomTransport = new MultiplayerTransport({
  channelName: ROOM_CHANNEL_NAME,
  wsUrl: initialWsUrl,
  onStatusChange: (nextStatus) => {
    if (nextStatus !== 'connected') {
      runtime.room.serverPlayersCount = null;
      runtime.room.serverDerashPool = null;
      ensureLocalFallbackDeck();
    }
    updateConnectionStatusUI();
    if (runtime.inRoom) {
      renderRoomTopbar();
    } else {
      renderLobby();
    }
  },
});

/* --------------------------------------------------------------------------
   Room Cycle, Crowd Occupancy & Multi-Tab Synchronization
   -------------------------------------------------------------------------- */

function rebuildTakenCartellas() {
  const r = runtime.room;
  const next = new Set(r.crowdTakenIds);
  r.peerCards.forEach((info, peerId) => {
    if (peerId !== PEER_ID && info && info.cartellaId) {
      next.add(info.cartellaId);
    }
  });
  r.takenCartellas = next;
}

function getTotalRoomPlayers() {
  const r = runtime.room;
  if (isAuthoritativeServerMode() && typeof r.serverPlayersCount === 'number') {
    return Math.min(MAX_ROOM_PLAYERS, Math.max(0, r.serverPlayersCount));
  }
  const peerCount = r.peerCards.size;
  const userCountedInPeers = r.peerCards.has(PEER_ID) ? 0 : r.userCartellaId ? 1 : 0;
  return Math.min(MAX_ROOM_PLAYERS, r.crowdTakenIds.size + peerCount + userCountedInPeers);
}

function hasRealHumanPlayerInRound() {
  const r = runtime.room;
  if (r.userCartellaId !== null) return true;
  for (const info of r.peerCards.values()) {
    if (info && info.cartellaId) return true;
  }
  return false;
}

function getRoomPot(stakeOverride = null) {
  const totalPlayers = getTotalRoomPlayers();
  const stake =
    stakeOverride !== null
      ? stakeOverride
      : runtime.room.userCartellaId
        ? runtime.room.userStakePaid
        : state.selectedStake;
  return totalPlayers * stake;
}

function getDerashAmount(stakeOverride = null) {
  const r = runtime.room;
  if (isAuthoritativeServerMode() && typeof r.serverDerashPool === 'number') {
    return Math.max(0, Math.round(r.serverDerashPool));
  }
  return Math.round(getRoomPot(stakeOverride) * DERASH_PAYOUT_RATE);
}

function formatDerash(amount) {
  return `${Math.max(0, Math.round(amount)).toLocaleString('en-US')} ETB`;
}

function pickAvailableCartellaId() {
  const r = runtime.room;
  for (let attempt = 0; attempt < 150; attempt++) {
    const candidate = Math.floor(Math.random() * TOTAL_CARTELLAS) + 1;
    if (candidate !== r.userCartellaId && !r.takenCartellas.has(candidate)) {
      return candidate;
    }
  }
  for (let id = 1; id <= TOTAL_CARTELLAS; id++) {
    if (id !== r.userCartellaId && !r.takenCartellas.has(id)) {
      return id;
    }
  }
  return 1;
}

function addAnonymousCrowdCard(silent = false) {
  const r = runtime.room;
  if (getTotalRoomPlayers() >= MAX_ROOM_PLAYERS) return null;

  const cartellaId = pickAvailableCartellaId();
  if (cartellaId === r.userCartellaId || r.takenCartellas.has(cartellaId)) {
    return null;
  }

  r.crowdTakenIds.add(cartellaId);
  rebuildTakenCartellas();

  if (
    !silent &&
    runtime.inRoom &&
    r.phase === 'INTERMISSION' &&
    r.previewCartellaId === cartellaId &&
    r.userCartellaId !== cartellaId
  ) {
    showToast(`Cartella #${cartellaId} was just taken for this round.`);
  }

  return cartellaId;
}

function serializeRoomSnapshot() {
  const r = runtime.room;
  return {
    leaderId: runtime.leaderId,
    leaderHeartbeatAt: runtime.leaderHeartbeatAt,
    roomNumber: r.roomNumber,
    phase: r.phase,
    intermissionEndsAt: r.intermissionEndsAt,
    nextDrawAt: r.nextDrawAt,
    crowdTakenIds: Array.from(r.crowdTakenIds),
    peerCards: Array.from(r.peerCards.entries()),
    drawDeck: r.drawDeck,
    calledNumbers: r.calledNumbers,
    roundConcluded: r.roundConcluded,
    lastWinner: r.lastWinner,
  };
}

function writeSharedRoomSnapshot(claimLeadership = false) {
  const now = Date.now();
  if (claimLeadership) {
    runtime.leaderId = PEER_ID;
    runtime.leaderHeartbeatAt = now;
  }
  runtime.lastLeaseSaveAt = now;
  try {
    localStorage.setItem(ROOM_SYNC_KEY, JSON.stringify(serializeRoomSnapshot()));
  } catch {
    // Ignore storage quota issues
  }
}

function readSharedRoomSnapshot() {
  try {
    const raw = localStorage.getItem(ROOM_SYNC_KEY);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

function isRoomLeader() {
  return runtime.leaderId === PEER_ID;
}

function applySharedRoomSnapshot(snap) {
  if (!snap) return;
  const r = runtime.room;
  const prevPhase = r.phase;
  const prevRound = r.roomNumber;

  runtime.leaderId = snap.leaderId || runtime.leaderId;
  runtime.leaderHeartbeatAt = snap.leaderHeartbeatAt || Date.now();

  if (snap.roomNumber !== prevRound) {
    r.userCartellaId = null;
    r.userStakePaid = 0;
    r.userMarked = new Set(['FREE']);
    r.autoDaub = state.profile.autoDaubDefault;
    r.winningLineCoords = null;
  }

  r.roomNumber = snap.roomNumber;
  r.phase = snap.phase;
  r.intermissionEndsAt = snap.intermissionEndsAt;
  r.intermissionRemaining = Math.max(0, Math.ceil((snap.intermissionEndsAt - Date.now()) / 1000));
  r.nextDrawAt = snap.nextDrawAt || 0;
  r.crowdTakenIds = new Set(Array.isArray(snap.crowdTakenIds) ? snap.crowdTakenIds : []);
  r.peerCards = new Map(Array.isArray(snap.peerCards) ? snap.peerCards : []);
  r.drawDeck = Array.isArray(snap.drawDeck) ? [...snap.drawDeck] : [];
  r.calledNumbers = Array.isArray(snap.calledNumbers) ? [...snap.calledNumbers] : [];
  r.calledSet = new Set(r.calledNumbers);
  r.roundConcluded = Boolean(snap.roundConcluded);
  r.lastWinner = snap.lastWinner || null;

  // Restore local user card if present in peerCards
  const ownCard = r.peerCards.get(PEER_ID);
  if (ownCard) {
    r.userCartellaId = ownCard.cartellaId;
    r.userStakePaid = ownCard.stake;
  }

  rebuildTakenCartellas();

  if (r.takenCartellas.has(r.previewCartellaId)) {
    r.previewCartellaId = pickAvailableCartellaId();
  }

  if (prevPhase !== r.phase || snap.roomNumber !== prevRound) {
    renderAll();
  }
}

function applyServerRoomSync(payload) {
  if (!payload || typeof payload !== 'object') return;
  const r = runtime.room;
  const prevPhase = r.phase;
  const prevRound = r.roomNumber;

  if (typeof payload.roomNumber === 'number' && payload.roomNumber !== prevRound) {
    r.userCartellaId = null;
    r.userStakePaid = 0;
    r.userMarked = new Set(['FREE']);
    r.autoDaub = state.profile.autoDaubDefault;
    r.winningLineCoords = null;
    r.pendingLock = null;
    r.peerCards = new Map();
  }

  if (typeof payload.roomNumber === 'number') {
    r.roomNumber = payload.roomNumber;
  }
  if (payload.phase === 'INTERMISSION' || payload.phase === 'LIVE') {
    r.phase = payload.phase;
  }

  const now = Date.now();
  if (typeof payload.intermissionEndsAt === 'number') {
    r.intermissionEndsAt = payload.intermissionEndsAt;
  } else if (typeof payload.remainingSeconds === 'number') {
    r.intermissionEndsAt = now + payload.remainingSeconds * 1000;
  }
  r.intermissionRemaining =
    typeof payload.remainingSeconds === 'number'
      ? Math.max(0, payload.remainingSeconds)
      : Math.max(0, Math.ceil((r.intermissionEndsAt - now) / 1000));

  r.nextDrawAt = typeof payload.nextDrawAt === 'number' ? payload.nextDrawAt : 0;
  r.autoDrawSecondsLeft =
    r.phase === 'LIVE' && r.nextDrawAt > 0
      ? (Math.max(0, r.nextDrawAt - now) / 1000).toFixed(1)
      : '3.5';

  r.serverPlayersCount =
    typeof payload.playersCount === 'number' ? payload.playersCount : r.serverPlayersCount;
  r.serverDerashPool =
    typeof payload.derashPool === 'number' ? payload.derashPool : r.serverDerashPool;

  const takenList = Array.isArray(payload.takenCartellas) ? payload.takenCartellas : [];
  r.crowdTakenIds = new Set(takenList.filter((id) => id !== r.userCartellaId));

  if (r.userCartellaId) {
    r.peerCards.set(PEER_ID, {
      cartellaId: r.userCartellaId,
      stake: r.userStakePaid || state.selectedStake,
      name: state.profile.name,
    });
  }

  r.calledNumbers = Array.isArray(payload.calledNumbers) ? [...payload.calledNumbers] : [];
  r.calledSet = new Set(r.calledNumbers);
  r.drawDeck = [];
  r.roundConcluded = Boolean(payload.roundConcluded);

  if (payload.lastWinner) {
    const sameRoundAsExisting =
      r.lastWinner && r.lastWinner.roundNumber === payload.lastWinner.roundNumber;
    r.lastWinner = {
      ...payload.lastWinner,
      isUserWinner: sameRoundAsExisting ? Boolean(r.lastWinner.isUserWinner) : false,
    };
  }

  rebuildTakenCartellas();

  if (r.takenCartellas.has(r.previewCartellaId)) {
    r.previewCartellaId = pickAvailableCartellaId();
  }

  if (prevPhase !== r.phase && r.phase === 'LIVE') {
    r.userMarked = new Set(['FREE']);
    r.winningLineCoords = null;
    runtime.winnerBoardSnapshot = null;
    if (els.winnerModal && !els.winnerModal.classList.contains('hidden')) {
      els.winnerModal.classList.add('hidden');
    }
    if (runtime.inRoom) {
      showToast(
        r.userCartellaId
          ? `Live Game started (${getTotalRoomPlayers()} / 300 players)`
          : `Live Game started (${getTotalRoomPlayers()} / 300 players · Spectator Mode)`,
        'success'
      );
    }
  }

  renderAll();
}

function handlePeerLockCartella(payload, msg) {
  if ((msg && msg.senderId === 'server') || isAuthoritativeServerMode()) return;
  const r = runtime.room;
  if (!payload || payload.roomNumber !== r.roomNumber || payload.peerId === PEER_ID) return;

  r.peerCards.set(payload.peerId, {
    cartellaId: payload.cartellaId,
    stake: payload.stake,
    name: payload.playerName || 'Remote Player',
  });
  r.crowdTakenIds.delete(payload.cartellaId);
  rebuildTakenCartellas();

  if (r.previewCartellaId === payload.cartellaId && r.userCartellaId !== payload.cartellaId) {
    r.previewCartellaId = pickAvailableCartellaId();
    if (runtime.inRoom && r.phase === 'INTERMISSION') {
      showToast(`Cartella #${payload.cartellaId} was just taken for this round.`);
    }
  }
  if (isRoomLeader()) {
    writeSharedRoomSnapshot(true);
  }
  renderAll();
}

function handlePeerClaimBingo(payload, msg) {
  if ((msg && msg.senderId === 'server') || isAuthoritativeServerMode()) return;
  const r = runtime.room;
  if (
    !payload ||
    payload.roomNumber !== r.roomNumber ||
    r.phase !== 'LIVE' ||
    r.roundConcluded ||
    payload.winnerPeerId === PEER_ID
  ) {
    return;
  }

  // Strictly verify peer card ownership and active pattern against called numbers
  const registeredPeer = r.peerCards.get(payload.winnerPeerId);
  if (!registeredPeer || registeredPeer.cartellaId !== payload.cartellaId) return;

  const markedPayload = Array.isArray(payload.markedIndices)
    ? payload.markedIndices
    : Array.isArray(payload.markedCells)
      ? payload.markedCells
      : null;

  const verification = validateBingoClaim({
    cartellaId: payload.cartellaId,
    markedCells: markedPayload,
    calledNumbers: r.calledNumbers,
    isBot: false,
  });
  if (!verification.valid || !verification.winningLine) return;

  concludeRoundWithWinner({
    winnerPeerId: payload.winnerPeerId,
    winnerName: payload.winnerName,
    isUserWinner: false,
    cartellaId: payload.cartellaId,
    winningLine: verification.winningLine,
    explicitDerash: payload.derashPrize,
    nextIntermissionEndsAt: payload.nextIntermissionEndsAt,
  });
}

function handleRoundWinnerEvent(payload) {
  const r = runtime.room;
  if (!payload || payload.roomNumber !== r.roomNumber || r.roundConcluded) return;

  const isBot = payload.winnerPeerId === 'bot';
  if (isBot && hasRealHumanPlayerInRound()) return;

  const verification = validateBingoClaim({
    cartellaId: payload.cartellaId,
    markedCells: null,
    calledNumbers: r.calledNumbers,
    isBot,
  });
  const verifiedLine =
    (verification.valid && verification.winningLine) ||
    payload.winningLine ||
    (isBot ? TWO_LINES_DEF : SINGLE_LINE_FALLBACK);

  concludeRoundWithWinner({
    winnerPeerId: payload.winnerPeerId,
    winnerName: payload.winnerName,
    isUserWinner: payload.winnerPeerId === PEER_ID,
    cartellaId: payload.cartellaId,
    winningLine: verifiedLine,
    explicitDerash: payload.derashPrize,
    nextIntermissionEndsAt: payload.nextIntermissionEndsAt,
  });
}

const roomProtocolHandlers = {
  HELLO: () => {
    if (!isAuthoritativeServerMode() && isRoomLeader()) {
      roomTransport.send('ROOM_SYNC', serializeRoomSnapshot());
    }
  },
  ROOM_SYNC: (payload, msg) => {
    if (msg && msg.senderId === 'server') {
      applyServerRoomSync(payload);
      return;
    }
    if (isAuthoritativeServerMode()) return;
    const r = runtime.room;
    if (
      payload &&
      (payload.roomNumber > r.roomNumber ||
        (payload.roomNumber === r.roomNumber &&
          (payload.calledNumbers?.length || 0) >= r.calledNumbers.length))
    ) {
      applySharedRoomSnapshot(payload);
      renderAll();
    }
  },
  LOCK_CONFIRMED: (payload) => {
    const r = runtime.room;
    if (!payload || payload.roomNumber !== r.roomNumber) return;
    r.pendingLock = null;
    r.userCartellaId = payload.cartellaId;
    r.userStakePaid = payload.stake || r.userStakePaid || state.selectedStake;
    r.peerCards.set(PEER_ID, {
      cartellaId: payload.cartellaId,
      stake: r.userStakePaid,
      name: state.profile.name,
    });
    r.crowdTakenIds.delete(payload.cartellaId);
    rebuildTakenCartellas();
    playSound('place');
    showToast(`Cartella #${payload.cartellaId} locked! Waiting for round start.`, 'success');
    renderAll();
  },
  LOCK_REJECTED: (payload) => {
    const r = runtime.room;
    const pending = r.pendingLock;
    const rejectedCardId = payload?.cartellaId;
    const matchesPending =
      (pending && (!rejectedCardId || pending.cartellaId === rejectedCardId)) ||
      (r.userCartellaId !== null && r.userCartellaId === rejectedCardId);

    if (matchesPending) {
      const refundAmount = pending?.stake || payload?.stake || r.userStakePaid || 0;
      if (refundAmount > 0) {
        syncPersistedStateFromStorage();
        state.walletBalance += refundAmount;
        recordWalletTransaction({
          txType: 'REFUND',
          direction: 'credit',
          label: `Cartella Lock Refund · Room #${r.roomNumber} (#${rejectedCardId || pending?.cartellaId || ''})`,
          amount: refundAmount,
          balanceAfter: state.walletBalance,
        });
        saveState();
      }
      if (payload?.existingCartellaId) {
        r.userCartellaId = payload.existingCartellaId;
        r.peerCards.set(PEER_ID, {
          cartellaId: payload.existingCartellaId,
          stake: r.userStakePaid || state.selectedStake,
          name: state.profile.name,
        });
      } else {
        r.userCartellaId = null;
        r.userStakePaid = 0;
        r.peerCards.delete(PEER_ID);
      }
      rebuildTakenCartellas();
    }

    r.pendingLock = null;
    playSound('error');
    showToast(payload?.reason || 'Could not lock cartella for this round.', 'error');
    renderAll();
  },
  CLAIM_REJECTED: (payload) => {
    playSound('error');
    showToast(payload?.reason || 'BINGO claim could not be verified.', 'error');
  },
  CROWD_UPDATE: (payload) => {
    if (isAuthoritativeServerMode()) return;
    const r = runtime.room;
    if (payload && payload.roomNumber === r.roomNumber && r.phase === 'INTERMISSION') {
      r.crowdTakenIds = new Set(payload.crowdTakenIds || []);
      if (Array.isArray(payload.peerCards)) {
        r.peerCards = new Map(payload.peerCards);
      }
      rebuildTakenCartellas();
      if (r.takenCartellas.has(r.previewCartellaId)) {
        r.previewCartellaId = pickAvailableCartellaId();
      }
      if (runtime.inRoom) {
        renderCartellaNumberGrid();
        renderPreviewPanel();
        renderRoomTopbar();
      } else {
        renderLobby();
      }
    }
  },
  LOCK_CARTELLA: handlePeerLockCartella,
  CARD_PLACED: handlePeerLockCartella,
  PHASE_LIVE: (payload) => {
    if (isAuthoritativeServerMode()) return;
    const r = runtime.room;
    if (payload && payload.roomNumber === r.roomNumber && r.phase !== 'LIVE') {
      r.phase = 'LIVE';
      r.drawDeck = Array.isArray(payload.drawDeck) ? [...payload.drawDeck] : [];
      r.calledNumbers = [];
      r.calledSet = new Set();
      r.userMarked = new Set(['FREE']);
      r.nextDrawAt = payload.nextDrawAt || Date.now() + AUTO_DRAW_MS;
      r.autoDrawSecondsLeft = '3.5';
      r.winningLineCoords = null;
      r.roundConcluded = false;
      if (Array.isArray(payload.crowdTakenIds)) {
        r.crowdTakenIds = new Set(payload.crowdTakenIds);
      }
      if (Array.isArray(payload.peerCards)) {
        r.peerCards = new Map(payload.peerCards);
      }
      rebuildTakenCartellas();
      if (runtime.inRoom) {
        showToast(
          r.userCartellaId
            ? `Live Game started (${getTotalRoomPlayers()} / 300 players)`
            : `Live Game started (${getTotalRoomPlayers()} / 300 players · Spectator Mode)`,
          'success'
        );
      }
      renderAll();
    }
  },
  BALL_DRAWN: (payload) => {
    const r = runtime.room;
    if (payload && payload.roomNumber === r.roomNumber && r.phase === 'LIVE' && !r.roundConcluded) {
      const nextNum = payload.num;
      if (!r.calledSet.has(nextNum)) {
        r.calledNumbers = Array.isArray(payload.calledNumbers)
          ? [...payload.calledNumbers]
          : [...r.calledNumbers, nextNum];
        r.calledSet = new Set(r.calledNumbers);
        r.drawDeck = Array.isArray(payload.drawDeck) ? [...payload.drawDeck] : r.drawDeck;
        r.nextDrawAt = payload.nextDrawAt || Date.now() + AUTO_DRAW_MS;
        r.autoDrawSecondsLeft = '3.5';

        if (runtime.activeTab === 'game' && runtime.gameScreen === 'room') {
          playSound('ball');
          speakBallCallout(nextNum);
        }

        renderLiveArena();
        popLatestBallVisual();
        applyAutoMarkForBall(nextNum);
      }
    }
  },
  CLAIM_BINGO: handlePeerClaimBingo,
  BINGO_CLAIMED: handlePeerClaimBingo,
  ROUND_WINNER: handleRoundWinnerEvent,
  BOT_BINGO_WIN: (payload) =>
    handleRoundWinnerEvent(payload ? { ...payload, winnerPeerId: 'bot' } : null),
  GUARANTEED_WINNER: handleRoundWinnerEvent,
  REACTION: (payload) => {
    if (payload && payload.roomNumber === runtime.room.roomNumber && payload.reaction) {
      spawnReactionBubble(payload.reaction);
    }
  },
  PEER_LEAVE: (payload) => {
    if (payload && payload.peerId === runtime.leaderId) {
      runtime.leaderHeartbeatAt = 0;
    }
  },
  VIRTUAL_CREDITS_GRANTED: (payload) => {
    const grants = Array.isArray(payload?.grants) ? payload.grants : [];
    if (grants.length === 0) return;

    syncPersistedStateFromStorage();
    const appliedSet = new Set(Array.isArray(state.appliedGrantIds) ? state.appliedGrantIds : []);
    const ackIds = [];
    let totalCredited = 0;

    for (const grant of grants) {
      const grantId = grant && grant.grantId ? String(grant.grantId) : '';
      const amount = Number(grant && grant.amount);
      if (!grantId) continue;
      ackIds.push(grantId);
      if (appliedSet.has(grantId) || !Number.isFinite(amount) || amount <= 0) {
        continue;
      }
      appliedSet.add(grantId);
      state.walletBalance += amount;
      totalCredited += amount;
      recordWalletTransaction({
        txType: 'TOPUP',
        direction: 'credit',
        label: grant.label || `Virtual Credits Approved (${grantId})`,
        amount,
        balanceAfter: state.walletBalance,
      });
    }

    state.appliedGrantIds = Array.from(appliedSet).slice(-100);
    if (totalCredited > 0) {
      saveState();
      playSound('place');
      showToast(`+${totalCredited} virtual credits approved by Admin!`, 'success');
      renderAll();
    }
    if (ackIds.length > 0) {
      roomTransport.send('CREDITS_ACK', { grantIds: ackIds });
    }
  },
  ACCOUNT_STATUS: (payload) => {
    if (payload && payload.isRestricted) {
      showToast('Your account is currently restricted by the Super Admin.', 'error');
    } else if (payload && payload.isRestricted === false) {
      showToast('Your account access has been restored by the Super Admin.', 'success');
    }
  },
};

roomTransport.registerHandlers(roomProtocolHandlers);

function startNewIntermission(incrementRound = true, broadcast = false, fixedEndsAt = null) {
  const r = runtime.room;
  const authoritative = isAuthoritativeServerMode();

  if (incrementRound) {
    r.roomNumber += 1;
  }

  r.phase = 'INTERMISSION';
  r.intermissionEndsAt = fixedEndsAt || Date.now() + INTERMISSION_SECONDS * 1000;
  r.intermissionRemaining = Math.max(0, Math.ceil((r.intermissionEndsAt - Date.now()) / 1000));
  r.lastCrowdJoinAt = Date.now();
  r.userCartellaId = null;
  r.userStakePaid = 0;
  r.pendingLock = null;
  r.crowdTakenIds = new Set();
  r.peerCards = new Map();
  r.takenCartellas = new Set();
  r.drawDeck = [];
  r.calledNumbers = [];
  r.calledSet = new Set();
  r.userMarked = new Set(['FREE']);
  r.autoDaub = state.profile.autoDaubDefault;
  r.nextDrawAt = 0;
  r.autoDrawSecondsLeft = '3.5';
  r.winningLineCoords = null;
  r.roundConcluded = false;

  if (!authoritative) {
    // Populate initial anonymous room occupancy (~120-165 cards, never wins)
    const initialCrowdCount = 120 + Math.floor(Math.random() * 45);
    for (let i = 0; i < initialCrowdCount; i++) {
      addAnonymousCrowdCard(true);
    }

    if (r.takenCartellas.has(r.previewCartellaId)) {
      r.previewCartellaId = pickAvailableCartellaId();
    }

    if (broadcast || isRoomLeader()) {
      writeSharedRoomSnapshot(true);
      roomTransport.send('ROOM_SYNC', serializeRoomSnapshot());
    }
  } else {
    r.serverPlayersCount = 0;
    r.serverDerashPool = 0;
  }

  renderAll();
}

function transitionToLiveGame(broadcast = true) {
  const r = runtime.room;
  if (r.phase === 'LIVE') return;

  r.phase = 'LIVE';
  r.calledNumbers = [];
  r.calledSet = new Set();
  r.userMarked = new Set(['FREE']);
  r.nextDrawAt = Date.now() + AUTO_DRAW_MS;
  r.autoDrawSecondsLeft = '3.5';
  r.winningLineCoords = null;
  r.roundConcluded = false;

  // Build shuffled 1..75 deck
  const deck = Array.from({ length: 75 }, (_, i) => i + 1);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  r.drawDeck = deck;

  if (broadcast && isRoomLeader()) {
    writeSharedRoomSnapshot(true);
    roomTransport.send('PHASE_LIVE', {
      roomNumber: r.roomNumber,
      drawDeck: r.drawDeck,
      nextDrawAt: r.nextDrawAt,
      crowdTakenIds: Array.from(r.crowdTakenIds),
      peerCards: Array.from(r.peerCards.entries()),
    });
  }

  if (runtime.inRoom) {
    showToast(
      r.userCartellaId
        ? `Live Game started (${getTotalRoomPlayers()} / 300 players)`
        : `Live Game started (${getTotalRoomPlayers()} / 300 players · Spectator Mode)`,
      'success'
    );
  }

  renderAll();
}

function drawNextBall() {
  const r = runtime.room;
  if (r.phase !== 'LIVE' || r.roundConcluded) return;

  if (r.drawDeck.length === 0) {
    resolveGuaranteedRoundWinner(true);
    return;
  }

  const nextNum = r.drawDeck.shift();
  r.calledNumbers.push(nextNum);
  r.calledSet.add(nextNum);
  r.nextDrawAt = Date.now() + AUTO_DRAW_MS;
  r.autoDrawSecondsLeft = '3.5';

  if (runtime.activeTab === 'game' && runtime.gameScreen === 'room') {
    playSound('ball');
    speakBallCallout(nextNum);
  }

  if (isRoomLeader()) {
    writeSharedRoomSnapshot(true);
    roomTransport.send('BALL_DRAWN', {
      roomNumber: r.roomNumber,
      num: nextNum,
      calledNumbers: r.calledNumbers,
      drawDeck: r.drawDeck,
      nextDrawAt: r.nextDrawAt,
    });
  }

  renderLiveArena();
  popLatestBallVisual();

  // Auto-Mark matching cell and automatically claim BINGO if a winning pattern completes
  applyAutoMarkForBall(nextNum);
  if (r.roundConcluded) {
    return;
  }

  // Conditional Winner Priority:
  // - If >= 1 real human player placed a card, bots NEVER win (only real players can claim BINGO).
  // - If 0 real human players are in the round, a bot ONLY qualifies upon completing TWO LINES.
  if (isRoomLeader() && !hasRealHumanPlayerInRound() && r.calledNumbers.length >= 8) {
    const botIds = Array.from(r.crowdTakenIds);
    for (let i = 0; i < botIds.length; i++) {
      const botCardId = botIds[i];
      const botValidation = validateBingoClaim({
        cartellaId: botCardId,
        markedCells: null,
        calledNumbers: r.calledNumbers,
        isBot: true,
      });
      if (botValidation.valid && botValidation.winningLine) {
        const botName = BOT_WINNER_NAMES[botCardId % BOT_WINNER_NAMES.length];
        const derashPrize = getDerashAmount(state.selectedStake);
        const nextEndsAt = Date.now() + INTERMISSION_SECONDS * 1000;

        roomTransport.send('ROUND_WINNER', {
          roomNumber: r.roomNumber,
          patternName: botValidation.patternName,
          winnerPeerId: 'bot',
          winnerName: botName,
          cartellaId: botCardId,
          winningLine: botValidation.winningLine,
          derashPrize,
          nextIntermissionEndsAt: nextEndsAt,
        });

        concludeRoundWithWinner({
          winnerPeerId: 'bot',
          winnerName: botName,
          isUserWinner: false,
          cartellaId: botCardId,
          winningLine: botValidation.winningLine,
          explicitDerash: derashPrize,
          nextIntermissionEndsAt: nextEndsAt,
        });
        return;
      }
    }
  }

  // If all 75 balls have been drawn, guarantee a round winner (never end without a winner)
  if (r.drawDeck.length === 0) {
    setTimeout(() => {
      if (runtime.room.phase === 'LIVE' && !runtime.room.roundConcluded && isRoomLeader()) {
        resolveGuaranteedRoundWinner(true);
      }
    }, 1500);
  }
}

function concludeRoundWithWinner({
  winnerPeerId = PEER_ID,
  winnerName,
  isUserWinner,
  cartellaId,
  winningLine,
  explicitDerash = null,
  nextIntermissionEndsAt = null,
}) {
  const r = runtime.room;
  if (r.roundConcluded) return;
  r.roundConcluded = true;

  syncPersistedStateFromStorage();

  const stakeUsed = r.userCartellaId ? r.userStakePaid : state.selectedStake;
  const derashPrize =
    explicitDerash !== null
      ? explicitDerash
      : Math.max(Math.round(stakeUsed * DERASH_PAYOUT_RATE), getDerashAmount(stakeUsed));
  const ballsCount = r.calledNumbers.length;
  const hadUserPlaced = Boolean(r.userCartellaId);

  const resolvedWinnerName = isUserWinner
    ? state.profile.name
    : winnerName === 'You'
      ? 'Remote Player'
      : winnerName;

  if (isUserWinner) {
    state.walletBalance += derashPrize;
    recordWalletTransaction({
      txType: 'DERASH_WIN',
      direction: 'credit',
      label: `BINGO Derash Win · Room #${r.roomNumber} (#${cartellaId})`,
      amount: derashPrize,
      balanceAfter: state.walletBalance,
    });
    playSound('win');
  }

  cancelSpeechCallout();

  const resolvedPatternName = winningLine
    ? winningLine.patternName || winningLine.label
    : 'Single Line';

  r.lastWinner = {
    roundNumber: r.roomNumber,
    winnerPeerId,
    winnerName: resolvedWinnerName,
    cartellaId,
    pot: derashPrize,
    lineLabel: winningLine ? winningLine.label : resolvedPatternName,
    patternName: resolvedPatternName,
    isUserWinner,
  };

  // Update leaderboard stats
  const lb = state.leaderboard;
  const lbKey = isUserWinner ? 'You' : resolvedWinnerName;
  if (!lb[lbKey]) {
    lb[lbKey] = {
      name: lbKey,
      wins: 0,
      bestStreak: 0,
      currentStreak: 0,
      totalWon: 0,
    };
  }
  Object.keys(lb).forEach((nameKey) => {
    if (nameKey === lbKey) {
      lb[nameKey].wins += 1;
      lb[nameKey].currentStreak += 1;
      lb[nameKey].bestStreak = Math.max(lb[nameKey].bestStreak, lb[nameKey].currentStreak);
      lb[nameKey].totalWon += derashPrize;
    } else {
      lb[nameKey].currentStreak = 0;
    }
  });

  // Record history entry
  state.history.unshift({
    roundNumber: r.roomNumber,
    patternName: resolvedPatternName,
    timestamp: Date.now(),
    stake: hadUserPlaced ? r.userStakePaid : 0,
    cartellaId: hadUserPlaced ? r.userCartellaId : null,
    winnerName: resolvedWinnerName,
    winnerCartellaId: cartellaId,
    isUserWinner,
    hadUserPlaced,
    payout: isUserWinner ? derashPrize : hadUserPlaced ? -r.userStakePaid : 0,
    ballsDrawn: ballsCount,
  });

  state.history = state.history.slice(0, 50);
  saveState();

  // Capture winning live board snapshot BEFORE resetting round state so gold cells remain lit behind Winner Modal
  const activeBoardWinCoords =
    isUserWinner && winningLine && Array.isArray(winningLine.coords)
      ? winningLine.coords
      : r.winningLineCoords;

  // Populate Celebration Modal & Winner Showcase if user is actively viewing the room
  if (runtime.activeTab === 'game' && runtime.gameScreen === 'room') {
    runtime.winnerBoardSnapshot = {
      cartellaId: r.userCartellaId,
      markedSet: new Set(r.userMarked),
      calledSet: new Set(r.calledSet),
      calledNumbers: [...r.calledNumbers],
      winningCoords: activeBoardWinCoords,
      derash: derashPrize,
      playersCount: getTotalRoomPlayers(),
    };
    openWinnerModal({
      winnerName: resolvedWinnerName,
      isUserWinner,
      cartellaId,
      winningLine,
      pot: derashPrize,
    });
  } else {
    runtime.winnerBoardSnapshot = null;
    showToast(
      `Room #${r.roomNumber} won by ${resolvedWinnerName} · ${resolvedPatternName} · Derash ${formatDerash(derashPrize)}`
    );
  }

  // Transition immediately to the next shared 45-second intermission
  const nextEndsAt = nextIntermissionEndsAt || Date.now() + INTERMISSION_SECONDS * 1000;
  startNewIntermission(
    true,
    !isAuthoritativeServerMode() && (isUserWinner || isRoomLeader()),
    nextEndsAt
  );
}

function resolveGuaranteedRoundWinner(broadcast = true) {
  const r = runtime.room;
  if (r.roundConcluded) return;

  const nextEndsAt = Date.now() + INTERMISSION_SECONDS * 1000;

  // Priority 1: If at least one real human player is in the round, a real player MUST win
  if (hasRealHumanPlayerInRound()) {
    const candidates = [];

    if (r.userCartellaId !== null) {
      const grid = getCartellaGrid(r.userCartellaId);
      const markedProgress = getMarkedCellIndices(grid, r.calledSet, r.userMarked).size;
      const calledProgress = getMarkedCellIndices(grid, r.calledSet, null).size;
      const markedValidation = validateBingoClaim({
        cartellaId: r.userCartellaId,
        markedCells: r.userMarked,
        calledNumbers: r.calledNumbers,
        isBot: false,
      });
      const calledValidation = validateBingoClaim({
        cartellaId: r.userCartellaId,
        markedCells: null,
        calledNumbers: r.calledNumbers,
        isBot: false,
      });
      const bestClaim = markedValidation.valid
        ? markedValidation
        : calledValidation.valid
          ? calledValidation
          : null;
      candidates.push({
        peerId: PEER_ID,
        name: state.profile.name,
        cartellaId: r.userCartellaId,
        stake: r.userStakePaid || state.selectedStake,
        completedLinesCount: bestClaim
          ? bestClaim.completedLinesCount
          : calledValidation.completedLinesCount,
        markedProgress,
        calledProgress,
        hasWinningPattern: Boolean(bestClaim),
        winningLine: (bestClaim && bestClaim.winningLine) || SINGLE_LINE_FALLBACK,
        isLocal: true,
      });
    }

    r.peerCards.forEach((info, peerId) => {
      if (peerId === PEER_ID || !info || !info.cartellaId) return;
      const grid = getCartellaGrid(info.cartellaId);
      const progress = getMarkedCellIndices(grid, r.calledSet, null).size;
      const validation = validateBingoClaim({
        cartellaId: info.cartellaId,
        markedCells: null,
        calledNumbers: r.calledNumbers,
        isBot: false,
      });
      candidates.push({
        peerId,
        name: info.name || 'Remote Player',
        cartellaId: info.cartellaId,
        stake: info.stake || state.selectedStake,
        completedLinesCount: validation.completedLinesCount,
        markedProgress: progress,
        calledProgress: progress,
        hasWinningPattern: validation.valid,
        winningLine: (validation.valid && validation.winningLine) || SINGLE_LINE_FALLBACK,
        isLocal: false,
      });
    });

    candidates.sort(
      (a, b) =>
        Number(b.hasWinningPattern) - Number(a.hasWinningPattern) ||
        b.completedLinesCount - a.completedLinesCount ||
        b.markedProgress - a.markedProgress ||
        b.calledProgress - a.calledProgress ||
        Number(b.isLocal) - Number(a.isLocal)
    );

    const winner = candidates[0];
    if (winner) {
      const derashPrize = Math.max(
        Math.round(winner.stake * DERASH_PAYOUT_RATE),
        getDerashAmount(winner.stake)
      );

      if (winner.isLocal) {
        r.winningLineCoords = winner.winningLine.coords;
        renderLiveArena();
      }

      if (broadcast) {
        roomTransport.send('ROUND_WINNER', {
          roomNumber: r.roomNumber,
          patternName: winner.winningLine.patternName || winner.winningLine.label,
          winnerPeerId: winner.peerId,
          winnerName: winner.name,
          cartellaId: winner.cartellaId,
          winningLine: winner.winningLine,
          derashPrize,
          nextIntermissionEndsAt: nextEndsAt,
        });
      }

      concludeRoundWithWinner({
        winnerPeerId: winner.peerId,
        winnerName: winner.name,
        isUserWinner: winner.isLocal,
        cartellaId: winner.cartellaId,
        winningLine: winner.winningLine,
        explicitDerash: derashPrize,
        nextIntermissionEndsAt: nextEndsAt,
      });
      return;
    }
  }

  // Priority 2: Zero real players in the round -> bot may ONLY win with Two Lines (TWO_LINES)
  const botIds = r.crowdTakenIds.size > 0 ? Array.from(r.crowdTakenIds) : [1];
  let bestBotId = botIds[0];
  let bestLinesCount = -1;
  let bestProgress = -1;
  let bestLine = null;

  for (let i = 0; i < botIds.length; i++) {
    const id = botIds[i];
    const grid = getCartellaGrid(id);
    const botValidation = validateBingoClaim({
      cartellaId: id,
      markedCells: null,
      calledNumbers: r.calledNumbers,
      isBot: true,
    });
    const progress = getMarkedCellIndices(grid, r.calledSet, null).size;
    const linesCount = botValidation.completedLinesCount;

    if (botValidation.valid && botValidation.winningLine) {
      if (
        !bestLine ||
        linesCount > bestLinesCount ||
        (linesCount === bestLinesCount && progress > bestProgress)
      ) {
        bestBotId = id;
        bestLinesCount = linesCount;
        bestProgress = progress;
        bestLine = botValidation.winningLine;
      }
    } else if (
      !bestLine &&
      (linesCount > bestLinesCount || (linesCount === bestLinesCount && progress > bestProgress))
    ) {
      bestBotId = id;
      bestLinesCount = linesCount;
      bestProgress = progress;
    }
  }

  const winningLine = bestLine || TWO_LINES_DEF;
  const botName = BOT_WINNER_NAMES[bestBotId % BOT_WINNER_NAMES.length];
  const derashPrize = getDerashAmount(state.selectedStake);

  if (broadcast) {
    roomTransport.send('ROUND_WINNER', {
      roomNumber: r.roomNumber,
      patternName: winningLine.patternName || 'Two Lines',
      winnerPeerId: 'bot',
      winnerName: botName,
      cartellaId: bestBotId,
      winningLine,
      derashPrize,
      nextIntermissionEndsAt: nextEndsAt,
    });
  }

  concludeRoundWithWinner({
    winnerPeerId: 'bot',
    winnerName: botName,
    isUserWinner: false,
    cartellaId: bestBotId,
    winningLine,
    explicitDerash: derashPrize,
    nextIntermissionEndsAt: nextEndsAt,
  });
}

/* --------------------------------------------------------------------------
   Global System Heartbeat (Strict 45s Intermission + 3.5s Automated Caller)
   -------------------------------------------------------------------------- */

function startRoomHeartbeat() {
  setInterval(() => {
    const r = runtime.room;
    const now = Date.now();

    if (isAuthoritativeServerMode()) {
      if (r.phase === 'INTERMISSION') {
        const remainingMs = Math.max(0, r.intermissionEndsAt - now);
        r.intermissionRemaining = Math.ceil(remainingMs / 1000);
      } else if (r.phase === 'LIVE') {
        const msLeft = r.nextDrawAt > 0 ? Math.max(0, r.nextDrawAt - now) : 0;
        r.autoDrawSecondsLeft = (msLeft / 1000).toFixed(1);
      }
      updateTimersOnly();
      return;
    }

    // Leader lease check & seamless failover across open tabs (LOCAL MODE)
    const latestSnap = readSharedRoomSnapshot();
    if (latestSnap) {
      runtime.leaderId = latestSnap.leaderId;
      runtime.leaderHeartbeatAt = latestSnap.leaderHeartbeatAt;
    }

    if (!runtime.leaderId || now - runtime.leaderHeartbeatAt > 2500) {
      writeSharedRoomSnapshot(true);
    }

    if (isRoomLeader() && now - runtime.lastLeaseSaveAt >= 1000) {
      writeSharedRoomSnapshot(true);
    }

    if (r.phase === 'INTERMISSION') {
      const remainingMs = Math.max(0, r.intermissionEndsAt - now);
      r.intermissionRemaining = Math.ceil(remainingMs / 1000);

      // Leader simulates gradual background room occupancy up to 300 capacity
      if (
        isRoomLeader() &&
        remainingMs > 800 &&
        now - r.lastCrowdJoinAt >= 1200 &&
        getTotalRoomPlayers() < 270
      ) {
        r.lastCrowdJoinAt = now;
        const burst = 1 + Math.floor(Math.random() * 2);
        let added = false;
        for (let i = 0; i < burst; i++) {
          if (addAnonymousCrowdCard(i > 0)) {
            added = true;
          }
        }
        if (added) {
          writeSharedRoomSnapshot(true);
          roomTransport.send('CROWD_UPDATE', {
            roomNumber: r.roomNumber,
            crowdTakenIds: Array.from(r.crowdTakenIds),
            peerCards: Array.from(r.peerCards.entries()),
          });
          if (runtime.inRoom) {
            renderCartellaNumberGrid();
            renderPreviewPanel();
            renderRoomTopbar();
          } else {
            renderLobby();
          }
        }
      }

      if (remainingMs <= 0) {
        if (isRoomLeader()) {
          transitionToLiveGame(true);
        } else {
          updateTimersOnly();
        }
      } else {
        updateTimersOnly();
      }
    } else if (r.phase === 'LIVE') {
      ensureLocalFallbackDeck();
      const msLeft = Math.max(0, r.nextDrawAt - now);
      r.autoDrawSecondsLeft = (msLeft / 1000).toFixed(1);
      if (msLeft <= 0) {
        if (isRoomLeader()) {
          drawNextBall();
        } else {
          updateTimersOnly();
        }
      } else {
        updateTimersOnly();
      }
    }
  }, 500);
}

function updateTimersOnly() {
  const r = runtime.room;
  if (r.phase === 'INTERMISSION') {
    const formatted = formatTimer(r.intermissionRemaining);
    els.lobbyRoomTimer.textContent = formatted;
    els.roomTimerDisplay.textContent = formatted;
    els.winnerNextCountdown.textContent = `Next 45s intermission running: ${formatted}`;
  } else {
    els.lobbyRoomTimer.textContent = `${r.calledNumbers.length}/75`;
    els.roomTimerDisplay.textContent = `${r.calledNumbers.length}/75`;
    els.nextDrawCountdown.textContent = `Next ball in ${r.autoDrawSecondsLeft}s`;
  }
}

/* --------------------------------------------------------------------------
   Navigation & Modal Helpers
   -------------------------------------------------------------------------- */

function setGameScreen(screen) {
  const nextScreen = screen === 'room' ? 'room' : 'landing';
  const changed = runtime.gameScreen !== nextScreen;
  runtime.gameScreen = nextScreen;
  runtime.inRoom = runtime.gameScreen === 'room';
  if (!runtime.inRoom) {
    cancelSpeechCallout();
  }
  if (changed && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }
}

function switchTab(tabName) {
  const changed = runtime.activeTab !== tabName;
  runtime.activeTab = tabName;
  if (tabName !== 'game') {
    cancelSpeechCallout();
  }

  els.navItems.forEach((btn) => {
    const isActive = btn.dataset.tab === tabName;
    btn.classList.toggle('active', isActive);
    if (isActive) {
      btn.setAttribute('aria-current', 'page');
    } else {
      btn.removeAttribute('aria-current');
    }
  });

  Object.entries(els.tabPanels).forEach(([key, panel]) => {
    const active = key === tabName;
    panel.hidden = !active;
    panel.classList.toggle('active', active);
  });

  if (changed && typeof window !== 'undefined' && typeof window.scrollTo === 'function') {
    window.scrollTo({ top: 0, behavior: 'auto' });
  }

  if (tabName === 'scores') renderScoresTab();
  if (tabName === 'history') renderHistoryTab();
  if (tabName === 'wallet') renderWalletTab();
  if (tabName === 'profile') renderProfileTab();
}

function updateWsFormControls(inputEl, saveBtnEl, statusTextEl, pillEl, status) {
  const isOnline = status === 'connected';
  if (pillEl) {
    pillEl.textContent = isOnline ? 'ONLINE LIVE' : 'LOCAL MODE';
    pillEl.classList.toggle('is-online', isOnline);
    pillEl.classList.toggle('is-local', !isOnline);
  }
  if (statusTextEl) {
    if (status === 'connected') {
      statusTextEl.textContent = 'Connected to authoritative multiplayer server';
    } else if (status === 'connecting') {
      statusTextEl.textContent = 'Connecting to WebSocket server...';
    } else if (status === 'reconnecting') {
      statusTextEl.textContent = 'Server unreachable — Local Mode fallback active';
    } else {
      statusTextEl.textContent = 'Local Mode active (BroadcastChannel + solo simulation)';
    }
  }
  if (inputEl && document.activeElement !== inputEl) {
    inputEl.value = state.profile.wsUrl || getDefaultWebSocketUrl();
  }
  if (saveBtnEl) {
    const activeUrl = roomTransport.wsUrl || '';
    const inputVal = inputEl ? inputEl.value.trim() : '';
    const isActiveConnection =
      state.profile.wsAutoConnect !== false &&
      Boolean(activeUrl) &&
      inputVal === activeUrl &&
      (status === 'connected' || status === 'connecting' || status === 'reconnecting');
    saveBtnEl.textContent = isActiveConnection ? 'Disconnect' : 'Connect';
  }
}

function updateConnectionStatusUI() {
  const status = roomTransport.getStatus();
  const isOnline = status === 'connected';

  if (els.roomConnectionPill) {
    els.roomConnectionPill.textContent = isOnline ? 'ONLINE LIVE' : 'LOCAL MODE';
    els.roomConnectionPill.classList.toggle('is-online', isOnline);
    els.roomConnectionPill.classList.toggle('is-local', !isOnline);
  }

  updateWsFormControls(
    els.settingsWsUrlInput,
    els.settingsWsSaveBtn,
    els.settingsWsStatusText,
    els.settingsConnectionPill,
    status
  );
  updateWsFormControls(
    els.profileWsUrlInput,
    els.profileWsSaveBtn,
    els.profileWsStatusText,
    els.profileConnectionPill,
    status
  );
}

function renderSettingsModal() {
  els.settingsWalletBalance.textContent = String(state.walletBalance);

  els.settingsVoiceToggle.classList.toggle('active', state.profile.voiceEnabled);
  els.settingsVoiceToggle.setAttribute('aria-pressed', String(state.profile.voiceEnabled));
  els.settingsVoiceToggle.textContent = state.profile.voiceEnabled ? 'On' : 'Off';

  els.settingsSoundToggle.classList.toggle('active', state.profile.soundEnabled);
  els.settingsSoundToggle.setAttribute('aria-pressed', String(state.profile.soundEnabled));
  els.settingsSoundToggle.textContent = state.profile.soundEnabled ? 'On' : 'Off';

  els.settingsAutoDaubToggle.classList.toggle('active', state.profile.autoDaubDefault);
  els.settingsAutoDaubToggle.setAttribute('aria-pressed', String(state.profile.autoDaubDefault));
  els.settingsAutoDaubToggle.textContent = state.profile.autoDaubDefault ? 'On' : 'Off';

  updateConnectionStatusUI();
}

function openSettingsModal() {
  renderSettingsModal();
  updatePWAInstallUI();
  els.settingsModal.classList.remove('hidden');
  els.closeSettingsBtn.focus();
}

function closeSettingsModal() {
  els.settingsModal.classList.add('hidden');
}

function openIosInstallModal() {
  els.iosInstallModal.classList.remove('hidden');
  els.closeIosInstallBtn.focus();
}

function closeIosInstallModal() {
  els.iosInstallModal.classList.add('hidden');
}

function openRulesModal() {
  els.rulesModal.classList.remove('hidden');
  els.closeRulesBtn.focus();
}

function closeRulesModal() {
  els.rulesModal.classList.add('hidden');
}

function openWinnerModal({ winnerName, isUserWinner, cartellaId, winningLine, pot }) {
  els.winnerKicker.textContent = isUserWinner ? 'YOU WON THE ROUND' : 'BINGO VERIFIED';
  els.winnerModalTitle.textContent = isUserWinner
    ? `${state.profile.name} Won!`
    : `${winnerName} Won!`;
  const patternDisplay = winningLine
    ? winningLine.label || winningLine.patternName
    : 'Single Line';
  els.winnerSubtitle.textContent = `Winning Cartella #${cartellaId}`;
  if (els.winnerPatternValue) {
    els.winnerPatternValue.textContent = patternDisplay;
  }
  els.winnerPrizeValue.textContent = isUserWinner
    ? `+${formatDerash(pot)}`
    : formatDerash(pot);

  // Render mini 5x5 winner showcase card
  const grid = getCartellaGrid(cartellaId);
  const winCoordSet = new Set(
    (winningLine ? winningLine.coords : []).map(([r, c]) => `${r}-${c}`)
  );
  els.winnerCardMini.innerHTML = '';
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const cell = document.createElement('div');
      const isFree = grid[row][col] === 'FREE';
      const isWin = winCoordSet.has(`${row}-${col}`);
      cell.className = `mini-cell${isFree ? ' is-free-star' : ''}${isWin ? ' is-win-line' : ''}`;
      cell.textContent = isFree ? '★' : String(grid[row][col]);
      els.winnerCardMini.appendChild(cell);
    }
  }

  els.winnerModal.classList.remove('hidden');
}

function closeWinnerModal() {
  runtime.winnerBoardSnapshot = null;
  els.winnerModal.classList.add('hidden');
  if (runtime.inRoom) {
    renderRoomView();
  }
}

/* --------------------------------------------------------------------------
   Render Functions
   -------------------------------------------------------------------------- */

function renderAll() {
  renderLobby();
  renderRoomView();
  renderSettingsModal();
  if (runtime.activeTab === 'scores') renderScoresTab();
  if (runtime.activeTab === 'history') renderHistoryTab();
  if (runtime.activeTab === 'wallet') renderWalletTab();
  if (runtime.activeTab === 'profile') renderProfileTab();
}

function renderLobby() {
  els.lobbyView.classList.toggle('hidden', runtime.inRoom);
  els.roomView.classList.toggle('hidden', !runtime.inRoom);

  els.stakeChips.forEach((chip) => {
    const val = Number(chip.dataset.stake);
    const active = val === state.selectedStake;
    chip.classList.toggle('active', active);
    chip.setAttribute('aria-checked', String(active));
  });

  els.playCtaBtn.textContent = `▶ PLAY ${state.selectedStake}`;
  els.lobbyWalletBalance.textContent = String(state.walletBalance);

  const r = runtime.room;
  els.lobbyRoomNumber.textContent = `Room #${r.roomNumber}`;
  els.lobbyRoomPhase.textContent =
    r.phase === 'INTERMISSION' ? '45s Intermission' : 'Live Game';
  els.lobbyRoomTimer.textContent =
    r.phase === 'INTERMISSION'
      ? formatTimer(r.intermissionRemaining)
      : `${r.calledNumbers.length}/75`;
  const totalP = getTotalRoomPlayers();
  els.lobbyRoomPlayers.textContent = `${totalP} / ${MAX_ROOM_PLAYERS}`;
  els.lobbyRoomDerash.textContent = formatDerash(getDerashAmount(state.selectedStake));
}

const LIVE_ELIGIBLE_PATTERNS_TEXT =
  'PATTERNS: ANY LINE • 2 LINES • 4 CORNERS • X • FULL HOUSE';

const PATTERN_SHAPE_LEGEND_ITEMS = [
  {
    name: 'Single Line',
    hits: [5, 6, 7, 8, 9, 12],
  },
  {
    name: 'Two Lines',
    hits: [5, 6, 7, 8, 9, 3, 13, 18, 23, 12],
  },
  {
    name: 'Four Corners',
    hits: [0, 4, 12, 20, 24],
  },
  {
    name: 'X-Pattern',
    hits: [0, 4, 6, 8, 12, 16, 18, 20, 24],
  },
  {
    name: 'Full House',
    hits: Array.from({ length: 25 }, (_, i) => i),
  },
];

function renderPatternShapeCards(container) {
  if (!container) return;
  container.innerHTML = '';
  PATTERN_SHAPE_LEGEND_ITEMS.forEach((item) => {
    const card = document.createElement('div');
    card.className = 'pattern-shape-card';

    const title = document.createElement('div');
    title.className = 'pattern-shape-title';
    title.textContent = item.name;
    card.appendChild(title);

    const gridEl = document.createElement('div');
    gridEl.className = 'pattern-shape-grid';
    gridEl.setAttribute('aria-hidden', 'true');
    const hitSet = new Set(item.hits);

    for (let idx = 0; idx < 25; idx++) {
      const cell = document.createElement('span');
      const isFree = idx === FREE_CELL_INDEX;
      const isHit = hitSet.has(idx);
      cell.className = `pattern-shape-cell${isHit ? ' is-hit' : ''}${isFree ? ' is-free' : ''}`;
      if (isFree) cell.textContent = '★';
      gridEl.appendChild(cell);
    }

    card.appendChild(gridEl);
    container.appendChild(card);
  });
}

function renderPatternModeControls() {
  if (els.livePatternBadge) {
    els.livePatternBadge.textContent = LIVE_ELIGIBLE_PATTERNS_TEXT;
  }
}

function renderRoomView() {
  if (!runtime.inRoom) return;

  renderRoomTopbar();
  renderPatternModeControls();

  const winnerModalOpen = els.winnerModal && !els.winnerModal.classList.contains('hidden');
  const showLiveSnapshot = winnerModalOpen && Boolean(runtime.winnerBoardSnapshot);
  const isIntermission = runtime.room.phase === 'INTERMISSION' && !showLiveSnapshot;

  els.intermissionArena.classList.toggle('hidden', !isIntermission);
  els.liveArena.classList.toggle('hidden', isIntermission);

  if (isIntermission) {
    renderCartellaNumberGrid();
    renderPreviewPanel();
  } else {
    renderLiveArena();
  }
}

function renderRoomTopbar() {
  const r = runtime.room;
  const activeStake = r.userCartellaId ? r.userStakePaid : state.selectedStake;
  const totalPlayers = getTotalRoomPlayers();
  const derash = getDerashAmount(activeStake);

  els.roomCapacityBadge.textContent = `Players: ${totalPlayers} / ${MAX_ROOM_PLAYERS}`;
  els.roomPlayersStat.textContent = `${totalPlayers} / ${MAX_ROOM_PLAYERS}`;
  els.roomDerashStat.textContent = formatDerash(derash);
  els.roomWalletBadge.textContent = String(state.walletBalance);
  els.roomStakeBadge.textContent = String(activeStake);

  const isLive = r.phase === 'LIVE';
  els.roomPhaseIndicator.classList.toggle('is-live', isLive);
  els.roomPhaseLabel.textContent = isLive ? 'LIVE GAME' : '45s TIMER';
  els.roomTimerDisplay.textContent = isLive
    ? `${r.calledNumbers.length}/75`
    : formatTimer(r.intermissionRemaining);

  if (els.roomPotSummary) {
    els.roomPotSummary.textContent = `Derash: ${formatDerash(derash)} (80% Pool) · Red tiles are taken for this round`;
  }

  if (r.lastWinner) {
    els.winnerShowcaseBanner.classList.remove('hidden');
    els.winnerShowcaseText.textContent = `Round #${r.lastWinner.roundNumber}: ${r.lastWinner.winnerName} · Card #${r.lastWinner.cartellaId} (${r.lastWinner.lineLabel}) · Derash ${formatDerash(r.lastWinner.pot)}`;
  } else {
    els.winnerShowcaseBanner.classList.add('hidden');
  }
}

function renderCartellaNumberGrid() {
  const r = runtime.room;
  const query = runtime.searchQuery.trim();
  const fragment = document.createDocumentFragment();

  let matchCount = 0;
  for (let id = 1; id <= TOTAL_CARTELLAS; id++) {
    if (query && !String(id).includes(query)) continue;
    matchCount++;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'cartella-num-btn';
    btn.dataset.cartellaId = String(id);
    btn.textContent = String(id);

    const isPlaced = r.userCartellaId === id;
    const isTaken = r.takenCartellas.has(id);
    const isPreviewing = r.previewCartellaId === id;

    if (isPlaced) {
      btn.classList.add('is-placed');
      btn.setAttribute('aria-label', `Cartella ${id}, Placed by you`);
    } else if (isTaken) {
      btn.classList.add('is-taken');
      btn.setAttribute('aria-disabled', 'true');
      btn.setAttribute('aria-label', `Cartella ${id}, Placed by another player`);
    } else if (isPreviewing) {
      btn.classList.add('is-previewing');
      btn.setAttribute('aria-label', `Cartella ${id}, Previewing`);
    } else {
      btn.setAttribute('aria-label', `Cartella ${id}, Available`);
    }

    fragment.appendChild(btn);
  }

  els.cartellaNumberGrid.innerHTML = '';
  if (matchCount === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-inline';
    empty.textContent = 'No cartellas match that number (enter 1–300).';
    els.cartellaNumberGrid.appendChild(empty);
  } else {
    els.cartellaNumberGrid.appendChild(fragment);
  }
}

function renderBingoBoard(container, grid, options = {}) {
  const { interactive = false, markedSet = null, calledSet = null, winningCoords = null, disabled = false } = options;
  const winSet = new Set((winningCoords || []).map(([r, c]) => `${r}-${c}`));

  container.innerHTML = '';

  // Header B-I-N-G-O
  BINGO_LETTERS.forEach((letter, colIdx) => {
    const head = document.createElement('div');
    head.className = 'bingo-col-head';
    head.dataset.col = String(colIdx);
    head.textContent = letter;
    container.appendChild(head);
  });

  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const val = grid[row][col];
      const cellEl = document.createElement(interactive ? 'button' : 'div');
      if (interactive) cellEl.type = 'button';

      cellEl.className = 'bingo-cell';
      if (val === 'FREE') {
        cellEl.classList.add('is-free');
        if (interactive) cellEl.classList.add('is-marked');
        cellEl.textContent = '★';
        cellEl.setAttribute('aria-label', 'Free space');
      } else {
        cellEl.textContent = String(val);
        if (interactive) {
          cellEl.dataset.val = String(val);
          if (disabled) {
            cellEl.classList.add('is-disabled');
            cellEl.disabled = true;
          } else {
            if (calledSet && calledSet.has(val)) {
              cellEl.classList.add('is-called-hint');
            }
            if (markedSet && markedSet.has(val)) {
              cellEl.classList.add('is-marked');
            }
          }
        }
      }

      if (winSet.has(`${row}-${col}`)) {
        cellEl.classList.add('is-winning-cell');
      }

      container.appendChild(cellEl);
    }
  }
}

function renderPreviewPanel() {
  const r = runtime.room;
  const id = r.previewCartellaId;
  const grid = getCartellaGrid(id);

  els.previewCartellaId.textContent = String(id);

  renderBingoBoard(els.previewBingoGrid, grid, { interactive: false });

  const isUserPlaced = r.userCartellaId !== null;
  const isThisPlacedByYou = r.userCartellaId === id;
  const isTaken = r.takenCartellas.has(id);
  const canAfford = state.walletBalance >= state.selectedStake;

  if (isThisPlacedByYou) {
    els.previewStatusText.textContent = 'Placed by you · Locked for upcoming round';
    els.placeCartellaBtn.textContent = `Cartella #${id} Placed`;
    els.placeCartellaBtn.disabled = true;
  } else if (isUserPlaced) {
    els.previewStatusText.textContent = `You already placed Cartella #${r.userCartellaId} for this round`;
    els.placeCartellaBtn.textContent = `Locked on #${r.userCartellaId}`;
    els.placeCartellaBtn.disabled = true;
  } else if (isTaken) {
    els.previewStatusText.textContent = 'Taken · Locked for this round';
    els.placeCartellaBtn.textContent = 'Taken';
    els.placeCartellaBtn.disabled = true;
  } else {
    els.previewStatusText.textContent = 'Available · Tap Place to lock for next round';
    els.placeCartellaBtn.textContent = `Place Cartella #${id} (${state.selectedStake})`;
    els.placeCartellaBtn.disabled = false;
  }

  els.inlineTopUpBtn.classList.toggle('hidden', isUserPlaced || canAfford);
  els.lockedRoundNotice.classList.toggle('hidden', !isUserPlaced);
}

function popLatestBallVisual() {
  els.latestBallVisual.classList.remove('pop');
  void els.latestBallVisual.offsetWidth;
  els.latestBallVisual.classList.add('pop');
}

function renderLiveArena() {
  const r = runtime.room;
  const winnerModalOpen = els.winnerModal && !els.winnerModal.classList.contains('hidden');
  const snap = winnerModalOpen && runtime.winnerBoardSnapshot ? runtime.winnerBoardSnapshot : null;

  const activeStake = r.userCartellaId ? r.userStakePaid : state.selectedStake;
  const derash = snap ? snap.derash : getDerashAmount(activeStake);
  const totalPlayers = snap ? snap.playersCount : getTotalRoomPlayers();
  const activeCardId = snap ? snap.cartellaId : r.userCartellaId;
  const called = snap ? snap.calledNumbers : r.calledNumbers;
  const calledSet = snap ? snap.calledSet : r.calledSet;
  const markedSet = snap ? snap.markedSet : r.userMarked;

  els.liveDerashValue.textContent = formatDerash(derash);
  els.livePlayersHeaderValue.textContent = `${totalPlayers} / ${MAX_ROOM_PLAYERS}`;
  els.liveHeaderCartellaId.textContent = activeCardId ? `#${activeCardId}` : 'Spectating';
  if (els.livePatternBadge) {
    els.livePatternBadge.textContent = LIVE_ELIGIBLE_PATTERNS_TEXT;
  }
  if (els.livePatternsLegend) {
    els.livePatternsLegend.classList.toggle('hidden', !runtime.showLivePatternsLegend);
  }
  if (els.livePatternsToggleBtn) {
    els.livePatternsToggleBtn.setAttribute('aria-expanded', String(runtime.showLivePatternsLegend));
  }

  const latest = called.length > 0 ? called[called.length - 1] : null;

  if (latest !== null) {
    els.latestBallLetter.textContent = getBallLetter(latest);
    els.latestBallNumber.textContent = String(latest);
    els.latestBallLabel.textContent = `Ball ${formatBall(latest)}`;
  } else {
    els.latestBallLetter.textContent = '--';
    els.latestBallNumber.textContent = '--';
    els.latestBallLabel.textContent = 'Waiting for first ball';
  }

  els.ballsDrawnCount.textContent = `${called.length} / 75 Drawn`;
  els.nextDrawCountdown.textContent = snap ? 'Round complete' : `Next ball in ${r.autoDrawSecondsLeft}s`;

  // Recent called numbers strip (newest first)
  els.recentBallsStrip.innerHTML = '';
  if (called.length === 0) {
    const empty = document.createElement('span');
    empty.className = 'empty-inline';
    empty.textContent = 'No balls drawn yet';
    els.recentBallsStrip.appendChild(empty);
  } else {
    const recentSlice = [...called].reverse().slice(0, 14);
    recentSlice.forEach((num, idx) => {
      const chip = document.createElement('span');
      chip.className = `called-ball-chip${idx === 0 ? ' is-latest' : ''}`;
      chip.textContent = formatBall(num);
      els.recentBallsStrip.appendChild(chip);
    });
  }

  // Optional 1-75 master board
  els.masterBoardGrid.classList.toggle('hidden', !runtime.showMasterBoard);
  els.toggleMasterBoardBtn.textContent = runtime.showMasterBoard
    ? 'Hide 1–75 Board'
    : 'Show 1–75 Board';
  if (runtime.showMasterBoard) {
    renderMasterBoard(calledSet);
  }

  // Player's placed cartella (ONLY this cartella is shown)
  const hasCard = Boolean(activeCardId);
  els.spectatorBanner.classList.toggle('hidden', hasCard);
  els.liveAutoDaubBtn.classList.toggle('hidden', !hasCard);
  els.claimBingoBtn.disabled = !hasCard || Boolean(snap);

  els.liveAutoDaubBtn.classList.toggle('active', r.autoDaub);
  els.liveAutoDaubBtn.setAttribute('aria-pressed', String(r.autoDaub));
  els.liveAutoDaubBtn.textContent = `Auto-Mark: ${r.autoDaub ? 'On' : 'Off'}`;

  if (hasCard) {
    els.liveCartellaId.textContent = String(activeCardId);
    els.liveCardSubtitle.textContent =
      'Win with Single Line, Two Lines, Four Corners, X-Pattern, or Full House (★ FREE).';
    const grid = getCartellaGrid(activeCardId);
    const verification = validateBingoClaim({
      cartellaId: activeCardId,
      markedCells: markedSet,
      calledNumbers: called,
      isBot: false,
    });
    const isValid = verification.valid && Boolean(verification.winningLine);
    const liveWinCoords = snap
      ? snap.winningCoords
      : r.winningLineCoords || (isValid && verification.winningLine ? verification.winningLine.coords : null);

    els.claimBingoBtn.classList.toggle('is-ready', isValid && !snap);
    els.claimBingoBtn.textContent = isValid
      ? `Claim BINGO! (${verification.winningLine.label || verification.patternName})`
      : 'Claim BINGO';
    renderBingoBoard(els.liveBingoGrid, grid, {
      interactive: true,
      markedSet,
      calledSet,
      winningCoords: liveWinCoords,
      disabled: Boolean(snap),
    });
  } else {
    els.claimBingoBtn.classList.remove('is-ready');
    els.claimBingoBtn.textContent = 'Claim BINGO';
    els.liveCartellaId.textContent = 'Spectating';
    els.liveCardSubtitle.textContent = 'No cartella placed for this round.';
    const sampleGrid = getCartellaGrid(1);
    renderBingoBoard(els.liveBingoGrid, sampleGrid, {
      interactive: true,
      disabled: true,
    });
  }
}

function renderMasterBoard(calledSet) {
  els.masterBoardGrid.innerHTML = '';
  for (let c = 0; c < 5; c++) {
    const colEl = document.createElement('div');
    colEl.className = 'master-col';
    const title = document.createElement('div');
    title.className = 'master-col-title';
    title.textContent = BINGO_LETTERS[c];
    colEl.appendChild(title);

    const start = c * 15 + 1;
    for (let n = start; n < start + 15; n++) {
      const cell = document.createElement('div');
      cell.className = `master-num${calledSet.has(n) ? ' is-called' : ''}`;
      cell.textContent = String(n);
      colEl.appendChild(cell);
    }
    els.masterBoardGrid.appendChild(colEl);
  }
}

/* --------------------------------------------------------------------------
   Secondary Tabs Rendering (SCORES, HISTORY, WALLET, PROFILE)
   -------------------------------------------------------------------------- */

function renderScoresTab() {
  const userKey = 'You';
  const userEntry = state.leaderboard[userKey] || {
    wins: 0,
    bestStreak: 0,
    totalWon: 0,
  };

  els.userScoreSummary.innerHTML = `
    <div class="stat-tile">
      <div class="stat-tile-label">Your Wins</div>
      <div class="stat-tile-value tabular">${userEntry.wins}</div>
    </div>
    <div class="stat-tile">
      <div class="stat-tile-label">Best Streak</div>
      <div class="stat-tile-value tabular">${userEntry.bestStreak}</div>
    </div>
    <div class="stat-tile">
      <div class="stat-tile-label">Total Derash Won</div>
      <div class="stat-tile-value tabular">${formatDerash(userEntry.totalWon)}</div>
    </div>
    <div class="stat-tile">
      <div class="stat-tile-label">Rounds Played</div>
      <div class="stat-tile-value tabular">${state.history.filter((h) => h.hadUserPlaced).length}</div>
    </div>
  `;

  const rows = Object.values(state.leaderboard).sort(
    (a, b) => b.wins - a.wins || b.totalWon - a.totalWon
  );

  els.scoresTableBody.innerHTML = '';
  rows.forEach((row, idx) => {
    const isYou = row.name === 'You';
    const displayName = isYou ? `${state.profile.name} (You)` : row.name;
    const glyph = isYou
      ? getAvatarGlyph(state.profile.name, state.profile.avatarIcon)
      : getAvatarGlyph(row.name, 'initial');
    const bgStyle = isYou ? ` style="background:${escapeHtml(state.profile.avatarColor)};"` : '';
    const tr = document.createElement('tr');
    if (isYou) tr.className = 'is-you-row';
    tr.innerHTML = `
      <td class="tabular">#${idx + 1}</td>
      <td>
        <span class="lb-player-cell">
          <span class="lb-avatar-chip"${bgStyle}>${escapeHtml(glyph)}</span>
          <span>${escapeHtml(displayName)}</span>
        </span>
      </td>
      <td class="num-col tabular">${row.wins}</td>
      <td class="num-col tabular">${row.bestStreak}</td>
      <td class="num-col tabular">${formatDerash(row.totalWon)}</td>
    `;
    els.scoresTableBody.appendChild(tr);
  });
}

function renderTransactionList(listEl, maxItems = 50) {
  if (!listEl) return;
  listEl.innerHTML = '';
  const items = state.transactions.slice(0, maxItems);
  if (items.length === 0) {
    const empty = document.createElement('li');
    empty.className = 'ledger-row';
    empty.innerHTML = '<div class="ledger-time">No wallet transactions recorded yet.</div>';
    listEl.appendChild(empty);
    return;
  }

  items.forEach((tx) => {
    const li = document.createElement('li');
    li.className = 'ledger-row';
    const timeStr = new Date(tx.timestamp).toLocaleTimeString([], {
      hour: '2-digit',
      minute: '2-digit',
    });
    const sign = tx.direction === 'credit' ? '+' : '-';
    const typeClass = `is-${String(tx.txType || 'TOPUP').toLowerCase()}`;
    const balanceLine =
      typeof tx.balanceAfter === 'number' ? `Bal: ${tx.balanceAfter} ETB` : '';

    li.innerHTML = `
      <div class="ledger-main">
        <div class="ledger-top">
          <span class="ledger-type-tag ${escapeHtml(typeClass)}">${escapeHtml(tx.txType)}</span>
          <span class="ledger-label">${escapeHtml(tx.label)}</span>
        </div>
        <div class="ledger-time tabular">${timeStr}</div>
      </div>
      <div class="ledger-right">
        <div class="ledger-amount ${tx.direction} tabular">${sign}${tx.amount} ETB</div>
        <div class="ledger-balance-after tabular">${escapeHtml(balanceLine)}</div>
      </div>
    `;
    listEl.appendChild(li);
  });
}

function renderHistoryTab() {
  els.historyFilterBtns.forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.historyFilter === runtime.historyFilter);
  });

  const filtered = state.history.filter((entry) => {
    if (runtime.historyFilter === 'wins') return entry.isUserWinner;
    if (runtime.historyFilter === 'losses') return entry.hadUserPlaced && !entry.isUserWinner;
    return true;
  });

  els.historyList.innerHTML = '';
  if (filtered.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'card-surface';
    empty.innerHTML =
      '<p class="section-sub">No completed rounds recorded yet. Play a round in the multiplayer room to see your match history here.</p>';
    els.historyList.appendChild(empty);
  } else {
    filtered.forEach((item) => {
      const row = document.createElement('article');
      row.className = 'history-item';

      let resultClass = 'draw';
      let resultText = 'Spectated';
      if (item.isUserWinner) {
        resultClass = 'win';
        resultText = `+${item.payout} Won`;
      } else if (item.hadUserPlaced) {
        resultClass = 'loss';
        resultText = `${item.payout} Lost`;
      }

      const timeStr = new Date(item.timestamp).toLocaleTimeString([], {
        hour: '2-digit',
        minute: '2-digit',
      });

      const cardDesc = item.cartellaId ? `Your Card #${item.cartellaId}` : 'No Card Placed';
      row.innerHTML = `
        <div>
          <div class="history-title tabular">Room #${item.roundNumber} · Winner: ${escapeHtml(item.winnerName)}</div>
          <div class="history-meta tabular">${timeStr} · ${cardDesc} · ${item.ballsDrawn} Balls Drawn</div>
        </div>
        <div class="history-result ${resultClass} tabular">${resultText}</div>
      `;
      els.historyList.appendChild(row);
    });
  }

  renderTransactionList(els.historyLedgerList, 20);
}

function syncPresetAmountButtons(amountValue) {
  const numeric = Number(amountValue);
  els.amountPresetBtns.forEach((btn) => {
    btn.classList.toggle('active', Number(btn.dataset.transferAmount) === numeric);
  });
}

function renderTransferPanel() {
  const isDeposit = runtime.walletMode === 'deposit';
  const method = PAYMENT_METHODS[runtime.paymentMethod] || PAYMENT_METHODS.telebirr;

  els.transferModeBtns.forEach((btn) => {
    const active = btn.dataset.transferMode === runtime.walletMode;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-pressed', String(active));
  });

  els.paymentMethodBtns.forEach((btn) => {
    const active = btn.dataset.paymentMethod === method.id;
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  });

  els.transferMethodGuide.classList.toggle('is-withdraw', !isDeposit);
  if (isDeposit) {
    els.transferMethodGuide.innerHTML = `
      <div class="transfer-guide-title">${escapeHtml(method.depositTitle)}</div>
      <div class="transfer-guide-account tabular">${escapeHtml(method.depositAccount)}</div>
      <div class="transfer-guide-note">${escapeHtml(method.depositNote)}</div>
    `;
  } else {
    els.transferMethodGuide.innerHTML = `
      <div class="transfer-guide-title">${escapeHtml(method.withdrawTitle)}</div>
      <div class="transfer-guide-note">${escapeHtml(method.withdrawNote)}</div>
    `;
  }

  els.transferAccountLabel.textContent = isDeposit
    ? method.accountLabelDeposit
    : method.accountLabelWithdraw;
  els.transferAccountInput.placeholder = method.accountPlaceholder;

  els.transferReferenceLabel.textContent = isDeposit
    ? method.refLabelDeposit
    : method.refLabelWithdraw;
  els.transferReferenceInput.placeholder = isDeposit
    ? method.refPlaceholderDeposit
    : method.refPlaceholderWithdraw;

  const rawAmount = Number(els.transferAmountInput.value);
  const displayAmount = Number.isFinite(rawAmount) && rawAmount > 0 ? Math.floor(rawAmount) : 0;
  const amountText = displayAmount > 0 ? `${displayAmount} ETB ` : '';

  els.submitTransferBtn.classList.toggle('is-deposit', isDeposit);
  els.submitTransferBtn.classList.toggle('is-withdraw', !isDeposit);
  els.submitTransferBtn.textContent = isDeposit
    ? `Deposit ${amountText}via ${method.name}`
    : `Withdraw ${amountText}to ${method.name}`;

  syncPresetAmountButtons(els.transferAmountInput.value);
}

function renderWalletTab() {
  els.walletTabBalance.textContent = String(state.walletBalance);
  renderTransferPanel();
  renderTransactionList(els.walletLedgerList, 50);
}

function renderProfileTab() {
  const avatarGlyph = getAvatarGlyph(state.profile.name, state.profile.avatarIcon);
  els.profileAvatarPreview.textContent = avatarGlyph;
  els.profileAvatarPreview.style.background = state.profile.avatarColor;
  els.profileNameHeading.textContent = state.profile.name;

  const userStats = state.leaderboard.You || { wins: 0, totalWon: 0, bestStreak: 0 };
  const playedRounds = state.history.filter((h) => h.hadUserPlaced);
  const playedCount = playedRounds.length;
  const totalWins = userStats.wins || playedRounds.filter((h) => h.isUserWinner).length;
  const winRate = playedCount > 0 ? Math.round((totalWins / playedCount) * 100) : 0;
  const biggestDerash = state.history.reduce(
    (maxVal, h) => (h.isUserWinner && h.payout > maxVal ? h.payout : maxVal),
    0
  );
  const totalEtbWon = userStats.totalWon || 0;

  els.profileStatsLine.textContent = `${totalWins} Wins · ${playedCount} Rounds Played · ${winRate}% Win Rate`;
  if (els.profilePlayerIdBadge) {
    const showTgId = Boolean(telegramInitialProfile || state.profile.telegramId);
    els.profilePlayerIdBadge.classList.toggle('hidden', !showTgId);
    if (showTgId) {
      els.profilePlayerIdBadge.textContent = `Telegram ID: ${state.profile.playerId || PEER_ID}`;
    }
  }
  els.playerNameInput.value = state.profile.name;

  els.avatarIconBtns.forEach((btn) => {
    const active = btn.dataset.avatarIcon === (state.profile.avatarIcon || 'initial');
    btn.classList.toggle('active', active);
    btn.setAttribute('aria-checked', String(active));
  });

  els.avatarColorDots.forEach((dot) => {
    dot.classList.toggle('active', dot.dataset.color === state.profile.avatarColor);
  });

  if (els.profileCareerStats) {
    els.profileCareerStats.innerHTML = `
      <div class="career-stat-card">
        <div class="career-stat-label">Rounds Played</div>
        <div class="career-stat-val tabular">${playedCount}</div>
      </div>
      <div class="career-stat-card">
        <div class="career-stat-label">Total Wins</div>
        <div class="career-stat-val is-emerald tabular">${totalWins}</div>
      </div>
      <div class="career-stat-card">
        <div class="career-stat-label">Win Rate</div>
        <div class="career-stat-val tabular">${winRate}%</div>
      </div>
      <div class="career-stat-card">
        <div class="career-stat-label">Biggest Derash</div>
        <div class="career-stat-val is-gold tabular">${formatDerash(biggestDerash)}</div>
      </div>
      <div class="career-stat-card">
        <div class="career-stat-label">Total ETB Won</div>
        <div class="career-stat-val is-gold tabular">${formatDerash(totalEtbWon)}</div>
      </div>
    `;
  }

  els.voicePrefToggle.classList.toggle('active', state.profile.voiceEnabled);
  els.voicePrefToggle.setAttribute('aria-pressed', String(state.profile.voiceEnabled));
  els.voicePrefToggle.textContent = state.profile.voiceEnabled ? 'On' : 'Off';

  els.soundPrefToggle.classList.toggle('active', state.profile.soundEnabled);
  els.soundPrefToggle.setAttribute('aria-pressed', String(state.profile.soundEnabled));
  els.soundPrefToggle.textContent = state.profile.soundEnabled ? 'On' : 'Off';

  els.autoDaubPrefToggle.classList.toggle('active', state.profile.autoDaubDefault);
  els.autoDaubPrefToggle.setAttribute('aria-pressed', String(state.profile.autoDaubDefault));
  els.autoDaubPrefToggle.textContent = state.profile.autoDaubDefault ? 'On' : 'Off';

  updateConnectionStatusUI();
}

/* --------------------------------------------------------------------------
   User Actions & Event Bindings
   -------------------------------------------------------------------------- */

function setWalletTransferMode(mode, shouldFocus = false) {
  runtime.walletMode = mode === 'withdraw' ? 'withdraw' : 'deposit';
  renderTransferPanel();
  if (shouldFocus) {
    els.walletTransferForm.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    els.transferAmountInput.focus();
  }
}

function setPaymentMethod(methodId) {
  if (!PAYMENT_METHODS[methodId]) return;
  runtime.paymentMethod = methodId;
  els.transferAccountInput.value = '';
  els.transferReferenceInput.value = '';
  renderTransferPanel();
}

function handleTransferSubmit(e) {
  e.preventDefault();
  syncPersistedStateFromStorage();

  const isDeposit = runtime.walletMode === 'deposit';
  const method = PAYMENT_METHODS[runtime.paymentMethod] || PAYMENT_METHODS.telebirr;
  const amount = Math.floor(Number(els.transferAmountInput.value));
  const accountRaw = els.transferAccountInput.value.trim();
  const referenceRaw = els.transferReferenceInput.value.trim();

  if (!Number.isFinite(amount) || amount < 10 || amount > 100000) {
    playSound('error');
    showToast('Enter an amount between 10 and 100,000 ETB.', 'error');
    els.transferAmountInput.focus();
    return;
  }

  const digitsOnly = accountRaw.replace(/\D/g, '');
  if (method.kind === 'phone') {
    if (digitsOnly.length < 9 || digitsOnly.length > 13) {
      playSound('error');
      showToast(`Enter a valid ${method.name} phone number (e.g. 0912345678).`, 'error');
      els.transferAccountInput.focus();
      return;
    }
  } else if (digitsOnly.length < 8 || digitsOnly.length > 18) {
    playSound('error');
    showToast(`Enter a valid ${method.name} account number.`, 'error');
    els.transferAccountInput.focus();
    return;
  }

  if (referenceRaw.length < 2) {
    playSound('error');
    showToast(
      isDeposit
        ? 'Enter your transaction reference or sender name.'
        : 'Enter the account holder full name.',
      'error'
    );
    els.transferReferenceInput.focus();
    return;
  }

  if (!isDeposit && amount > state.walletBalance) {
    playSound('error');
    showToast(
      `Insufficient balance (${state.walletBalance} ETB available for withdrawal).`,
      'error'
    );
    return;
  }

  if (isDeposit) {
    state.walletBalance += amount;
    recordWalletTransaction({
      txType: 'DEPOSIT',
      direction: 'credit',
      label: `Deposit · ${method.name} (${accountRaw}) · ${referenceRaw}`,
      amount,
      balanceAfter: state.walletBalance,
    });
    showToast(`Deposited +${amount} ETB via ${method.name}.`, 'success');
  } else {
    state.walletBalance -= amount;
    recordWalletTransaction({
      txType: 'WITHDRAW',
      direction: 'debit',
      label: `Withdraw · ${method.name} (${accountRaw}) · ${referenceRaw}`,
      amount,
      balanceAfter: state.walletBalance,
    });
    showToast(`Withdrew ${amount} ETB to ${method.name} (${accountRaw}).`, 'success');
  }

  saveState();
  playSound('place');
  els.transferAccountInput.value = '';
  els.transferReferenceInput.value = '';
  renderAll();
}

function quickTopUpWallet(amount) {
  syncPersistedStateFromStorage();
  state.walletBalance += amount;
  recordWalletTransaction({
    txType: 'TOPUP',
    direction: 'credit',
    label: 'Quick Wallet Top-Up (Settings)',
    amount,
    balanceAfter: state.walletBalance,
  });
  saveState();
  playSound('place');
  showToast(`Added +${amount} ETB to your wallet.`, 'success');
  renderAll();
}

function toggleVoiceCallout() {
  state.profile.voiceEnabled = !state.profile.voiceEnabled;
  if (!state.profile.voiceEnabled) {
    cancelSpeechCallout();
  }
  saveState();
  renderProfileTab();
  renderSettingsModal();
}

function toggleSoundEffects() {
  state.profile.soundEnabled = !state.profile.soundEnabled;
  saveState();
  renderProfileTab();
  renderSettingsModal();
}

function toggleAutoDaubDefault() {
  state.profile.autoDaubDefault = !state.profile.autoDaubDefault;
  runtime.room.autoDaub = state.profile.autoDaubDefault;
  saveState();
  renderProfileTab();
  renderSettingsModal();
  if (runtime.room.autoDaub) {
    syncAllCalledMarksAndAutoClaim();
  } else {
    renderLiveArena();
  }
}

function evaluateAutoMarkClaim() {
  const r = runtime.room;
  if (r.phase !== 'LIVE' || !r.userCartellaId || r.roundConcluded || !r.autoDaub) {
    return false;
  }
  const verification = validateBingoClaim({
    cartellaId: r.userCartellaId,
    markedCells: r.userMarked,
    calledNumbers: r.calledNumbers,
    isBot: false,
  });
  if (verification.valid && verification.winningLine) {
    handleClaimBingo({ autoClaim: true });
    return true;
  }
  return false;
}

function applyAutoMarkForBall(calledNum) {
  const r = runtime.room;
  if (r.phase !== 'LIVE' || !r.userCartellaId || r.roundConcluded || !r.autoDaub) {
    return false;
  }
  if (!r.calledSet.has(calledNum)) return false;

  const userGrid = getCartellaGrid(r.userCartellaId);
  let matched = false;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      if (userGrid[row][col] === calledNum) {
        if (!r.userMarked.has(calledNum)) {
          r.userMarked.add(calledNum);
          matched = true;
        }
      }
    }
  }

  if (!matched) return false;

  if (runtime.activeTab === 'game' && runtime.gameScreen === 'room') {
    playSound('daub');
  }
  renderLiveArena();
  return evaluateAutoMarkClaim();
}

function syncAllCalledMarksAndAutoClaim() {
  const r = runtime.room;
  if (r.phase !== 'LIVE' || !r.userCartellaId || r.roundConcluded || !r.autoDaub) {
    renderLiveArena();
    return false;
  }
  const grid = getCartellaGrid(r.userCartellaId);
  let newlyMarked = false;
  for (let row = 0; row < 5; row++) {
    for (let col = 0; col < 5; col++) {
      const val = grid[row][col];
      if (val !== 'FREE' && r.calledSet.has(val) && !r.userMarked.has(val)) {
        r.userMarked.add(val);
        newlyMarked = true;
      }
    }
  }
  if (newlyMarked && runtime.activeTab === 'game' && runtime.gameScreen === 'room') {
    playSound('daub');
  }
  renderLiveArena();
  return evaluateAutoMarkClaim();
}

function placeSelectedCartella() {
  const r = runtime.room;
  if (r.phase !== 'INTERMISSION') return;

  const id = r.previewCartellaId;
  if (r.userCartellaId !== null) {
    showToast(`You already placed Cartella #${r.userCartellaId} for this round.`);
    return;
  }
  if (r.takenCartellas.has(id)) {
    showToast(`Cartella #${id} is already taken. Choose another card.`, 'error');
    playSound('error');
    return;
  }

  syncPersistedStateFromStorage();
  const stake = state.selectedStake;
  if (state.walletBalance < stake) {
    showToast(`Need ${stake} credits to place a card. Top up your wallet!`, 'error');
    playSound('error');
    renderPreviewPanel();
    return;
  }

  state.walletBalance -= stake;
  recordWalletTransaction({
    txType: 'STAKE',
    direction: 'debit',
    label: `Stake Placed · Room #${r.roomNumber} (#${id})`,
    amount: stake,
    balanceAfter: state.walletBalance,
  });
  saveState();

  r.userCartellaId = id;
  r.userStakePaid = stake;
  r.crowdTakenIds.delete(id);
  r.peerCards.set(PEER_ID, { cartellaId: id, stake, name: state.profile.name });
  rebuildTakenCartellas();

  const authoritative = isAuthoritativeServerMode();
  r.pendingLock = authoritative ? { roomNumber: r.roomNumber, cartellaId: id, stake } : null;

  if (!authoritative && isRoomLeader()) {
    writeSharedRoomSnapshot(true);
  }
  roomTransport.send('LOCK_CARTELLA', {
    roomNumber: r.roomNumber,
    peerId: PEER_ID,
    playerId: PEER_ID,
    playerName: state.profile.name,
    cartellaId: id,
    stake,
  });

  if (!authoritative) {
    playSound('place');
    showToast(`Cartella #${id} placed! Waiting for round start.`, 'success');
  }

  renderAll();
}

function handleClaimBingo({ autoClaim = false } = {}) {
  const r = runtime.room;
  if (r.phase !== 'LIVE' || !r.userCartellaId || r.roundConcluded) return;

  // Anti-cheat & strict pattern check: ensure every non-FREE cell in a completed winning pattern is called & marked
  const verification = validateBingoClaim({
    cartellaId: r.userCartellaId,
    markedCells: r.userMarked,
    calledNumbers: r.calledNumbers,
    isBot: false,
  });

  if (!verification.valid || !verification.winningLine) {
    if (!autoClaim) {
      playSound('error');
      if (verification.unmarkedCalledLine) {
        showToast(
          `You have a called BINGO (${verification.unmarkedCalledLine.label})! Mark all called numbers in the pattern, then tap Claim BINGO.`,
          'error'
        );
      } else {
        showToast(
          'No valid winning pattern completed yet! Complete Single Line, Two Lines, Four Corners, X-Pattern, or Full House on called numbers.',
          'error'
        );
      }
    }
    return;
  }

  const { winningLine } = verification;
  r.winningLineCoords = winningLine.coords;
  renderLiveArena();

  if (autoClaim) {
    showToast(`Auto-Mark completed ${winningLine.label}! Claiming BINGO...`, 'success');
  }

  const grid = getCartellaGrid(r.userCartellaId);
  const markedIndices = Array.from(
    getMarkedCellIndices(grid, r.calledSet, r.userMarked, r.calledNumbers)
  );

  if (isAuthoritativeServerMode()) {
    roomTransport.send('CLAIM_BINGO', {
      roomNumber: r.roomNumber,
      playerId: PEER_ID,
      winnerPeerId: PEER_ID,
      playerName: state.profile.name,
      winnerName: state.profile.name,
      cartellaId: r.userCartellaId,
      markedCells: Array.from(r.userMarked),
      markedIndices,
      winningLine,
    });
    if (!autoClaim) {
      showToast('Verifying BINGO claim with server...');
    }
    return;
  }

  const stakeUsed = r.userStakePaid || state.selectedStake;
  const derashPrize = Math.max(
    Math.round(stakeUsed * DERASH_PAYOUT_RATE),
    getDerashAmount(stakeUsed)
  );
  const nextEndsAt = Date.now() + INTERMISSION_SECONDS * 1000;

  roomTransport.send('CLAIM_BINGO', {
    roomNumber: r.roomNumber,
    patternName: winningLine.patternName || winningLine.label,
    winnerPeerId: PEER_ID,
    winnerName: state.profile.name,
    cartellaId: r.userCartellaId,
    markedCells: Array.from(r.userMarked),
    markedIndices,
    winningLine,
    derashPrize,
    nextIntermissionEndsAt: nextEndsAt,
  });

  concludeRoundWithWinner({
    winnerPeerId: PEER_ID,
    winnerName: state.profile.name,
    isUserWinner: true,
    cartellaId: r.userCartellaId,
    winningLine,
    explicitDerash: derashPrize,
    nextIntermissionEndsAt: nextEndsAt,
  });
}

function bindEvents() {
  // Unlock Web Audio API on first user gesture
  document.addEventListener('pointerdown', unlockAudioContext, { passive: true });
  document.addEventListener('keydown', unlockAudioContext, { passive: true });

  // Top header & modals
  els.brandHomeBtn.addEventListener('click', (e) => {
    e.preventDefault();
    setGameScreen('landing');
    switchTab('game');
    renderAll();
  });

  els.openSettingsBtn.addEventListener('click', openSettingsModal);
  els.closeSettingsBtn.addEventListener('click', closeSettingsModal);
  els.settingsModal.addEventListener('click', (e) => {
    if (e.target === els.settingsModal) closeSettingsModal();
  });

  els.installAppBtn.addEventListener('click', triggerPWAInstall);
  els.settingsInstallBtn.addEventListener('click', triggerPWAInstall);
  els.closeIosInstallBtn.addEventListener('click', closeIosInstallModal);
  els.iosInstallModal.addEventListener('click', (e) => {
    if (e.target === els.iosInstallModal) closeIosInstallModal();
  });

  els.settingsVoiceToggle.addEventListener('click', toggleVoiceCallout);
  els.settingsSoundToggle.addEventListener('click', toggleSoundEffects);
  els.settingsAutoDaubToggle.addEventListener('click', toggleAutoDaubDefault);

  function handleWsConnectFormSubmit(inputEl) {
    const rawUrl = inputEl ? inputEl.value.trim() : '';
    const status = roomTransport.getStatus();
    const isActiveMatch =
      state.profile.wsAutoConnect !== false &&
      Boolean(roomTransport.wsUrl) &&
      rawUrl === roomTransport.wsUrl &&
      (status === 'connected' || status === 'connecting' || status === 'reconnecting');

    if (isActiveMatch || !rawUrl) {
      state.profile.wsAutoConnect = false;
      if (rawUrl) {
        state.profile.wsUrl = rawUrl;
      }
      saveState();
      roomTransport.setWsUrl('');
      updateConnectionStatusUI();
      showToast('Disconnected from server. Switched to Local Mode.');
      return;
    }

    if (!isValidWebSocketUrl(rawUrl)) {
      playSound('error');
      showToast('Enter a valid ws:// or wss:// WebSocket URL.', 'error');
      if (inputEl) inputEl.focus();
      return;
    }

    const defaultWsUrl = getDefaultWebSocketUrl();
    state.profile.wsUrl = rawUrl;
    state.profile.wsCustomOverride = rawUrl !== defaultWsUrl;
    state.profile.wsAutoConnect = true;
    saveState();
    roomTransport.setWsUrl(rawUrl);
    updateConnectionStatusUI();
    showToast('Connecting to multiplayer server...', 'success');
  }

  [
    { input: els.settingsWsUrlInput, btn: els.settingsWsSaveBtn, form: els.settingsWsForm },
    { input: els.profileWsUrlInput, btn: els.profileWsSaveBtn, form: els.profileWsForm },
  ].forEach(({ input, btn, form }) => {
    if (input) {
      input.addEventListener('input', () => {
        if (!btn) return;
        const val = input.value.trim();
        const status = roomTransport.getStatus();
        const isActiveMatch =
          state.profile.wsAutoConnect !== false &&
          Boolean(roomTransport.wsUrl) &&
          val === roomTransport.wsUrl &&
          (status === 'connected' || status === 'connecting' || status === 'reconnecting');
        btn.textContent = isActiveMatch ? 'Disconnect' : 'Connect';
      });
    }
    if (form) {
      form.addEventListener('submit', (e) => {
        e.preventDefault();
        handleWsConnectFormSubmit(input);
      });
    }
  });

  els.settingsTopUpBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      quickTopUpWallet(Number(btn.dataset.settingsTopup));
    });
  });

  els.openRulesBtn.addEventListener('click', openRulesModal);
  els.closeRulesBtn.addEventListener('click', closeRulesModal);
  els.rulesModal.addEventListener('click', (e) => {
    if (e.target === els.rulesModal) closeRulesModal();
  });

  els.closeWinnerModalBtn.addEventListener('click', closeWinnerModal);
  els.winnerModal.addEventListener('click', (e) => {
    if (e.target === els.winnerModal) closeWinnerModal();
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      closeSettingsModal();
      closeIosInstallModal();
      closeRulesModal();
      closeWinnerModal();
    }
  });

  // Bottom 5-tab navigation (Smart two-step GAME button navigation)
  els.navItems.forEach((btn) => {
    btn.addEventListener('click', () => {
      const targetTab = btn.dataset.tab;
      if (targetTab === 'game') {
        if (runtime.activeTab !== 'game') {
          // Step 1: Coming from a non-game tab -> bring user to Active Game/Room screen
          setGameScreen('room');
        } else if (runtime.gameScreen === 'room') {
          // Step 2: Already on Active Game/Room screen -> return to Front Welcome/Lobby screen
          setGameScreen('landing');
        } else {
          setGameScreen('landing');
        }
        switchTab('game');
        renderAll();
        return;
      }
      switchTab(targetTab);
    });
  });

  // Lobby Stake Chips & PLAY button
  els.stakeChips.forEach((chip) => {
    chip.addEventListener('click', () => {
      state.selectedStake = Number(chip.dataset.stake);
      saveState();
      renderLobby();
      if (runtime.inRoom) renderPreviewPanel();
    });
  });

  els.playCtaBtn.addEventListener('click', () => {
    setGameScreen('room');
    switchTab('game');
    renderAll();
  });

  els.backToLobbyBtn.addEventListener('click', () => {
    setGameScreen('landing');
    renderAll();
  });

  els.refreshRoomBtn.addEventListener('click', () => {
    roomTransport.send('HELLO', {});
    if (!isAuthoritativeServerMode()) {
      const snap = readSharedRoomSnapshot();
      if (snap && Date.now() - snap.leaderHeartbeatAt < 4000) {
        applySharedRoomSnapshot(snap);
      }
    }
    renderAll();
    showToast(`Room #${runtime.room.roomNumber} synced · ${getTotalRoomPlayers()} / ${MAX_ROOM_PLAYERS} players`);
  });

  // Intermission Search & Random Available
  els.cartellaSearchInput.addEventListener('input', (e) => {
    const val = e.target.value.replace(/\D/g, '');
    e.target.value = val;
    runtime.searchQuery = val;
    els.clearSearchBtn.classList.toggle('hidden', !val);

    const parsed = Number(val);
    if (parsed >= 1 && parsed <= TOTAL_CARTELLAS) {
      runtime.room.previewCartellaId = parsed;
      renderPreviewPanel();
    }
    renderCartellaNumberGrid();
  });

  els.clearSearchBtn.addEventListener('click', () => {
    runtime.searchQuery = '';
    els.cartellaSearchInput.value = '';
    els.clearSearchBtn.classList.add('hidden');
    renderCartellaNumberGrid();
  });

  els.randomPreviewBtn.addEventListener('click', () => {
    const id = pickAvailableCartellaId();
    runtime.room.previewCartellaId = id;
    runtime.searchQuery = '';
    els.cartellaSearchInput.value = '';
    els.clearSearchBtn.classList.add('hidden');
    renderCartellaNumberGrid();
    renderPreviewPanel();

    const targetBtn = els.cartellaNumberGrid.querySelector(`[data-cartella-id="${id}"]`);
    if (targetBtn) {
      targetBtn.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
    }
  });

  els.cartellaNumberGrid.addEventListener('click', (e) => {
    const btn = e.target.closest('.cartella-num-btn');
    if (!btn) return;
    const id = Number(btn.dataset.cartellaId);
    if (runtime.room.takenCartellas.has(id)) {
      playSound('error');
      showToast(`Cartella #${id} is already taken for this round.`, 'error');
      return;
    }
    runtime.room.previewCartellaId = id;
    renderCartellaNumberGrid();
    renderPreviewPanel();
  });

  els.placeCartellaBtn.addEventListener('click', placeSelectedCartella);
  els.inlineTopUpBtn.addEventListener('click', () => {
    switchTab('wallet');
    setWalletTransferMode('deposit', true);
  });

  // Live Quick Reactions
  els.reactionBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      sendQuickReaction(btn.dataset.reaction);
    });
  });

  // Live Arena Controls
  if (els.livePatternsToggleBtn) {
    els.livePatternsToggleBtn.addEventListener('click', () => {
      runtime.showLivePatternsLegend = !runtime.showLivePatternsLegend;
      renderLiveArena();
    });
  }

  els.toggleMasterBoardBtn.addEventListener('click', () => {
    runtime.showMasterBoard = !runtime.showMasterBoard;
    renderLiveArena();
  });

  els.liveAutoDaubBtn.addEventListener('click', () => {
    const r = runtime.room;
    r.autoDaub = !r.autoDaub;
    if (r.autoDaub) {
      syncAllCalledMarksAndAutoClaim();
    } else {
      renderLiveArena();
    }
  });

  els.liveBingoGrid.addEventListener('click', (e) => {
    const cell = e.target.closest('.bingo-cell');
    if (!cell || cell.disabled || cell.classList.contains('is-free')) return;
    const r = runtime.room;
    if (r.phase !== 'LIVE' || !r.userCartellaId || r.roundConcluded) return;

    const val = Number(cell.dataset.val);
    if (!r.calledSet.has(val)) {
      playSound('error');
      showToast(`${formatBall(val)} has not been called yet.`, 'error');
      return;
    }

    if (r.userMarked.has(val)) {
      r.userMarked.delete(val);
    } else {
      r.userMarked.add(val);
      playSound('daub');
    }
    renderLiveArena();
    if (r.autoDaub) {
      evaluateAutoMarkClaim();
    }
  });

  els.claimBingoBtn.addEventListener('click', () => handleClaimBingo({ autoClaim: false }));

  // History Filters
  els.historyFilterBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      runtime.historyFilter = btn.dataset.historyFilter;
      renderHistoryTab();
    });
  });

  // Wallet Deposit & Withdraw Controls
  els.walletShortcutBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      setWalletTransferMode(btn.dataset.walletShortcut, true);
    });
  });

  els.transferModeBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      setWalletTransferMode(btn.dataset.transferMode, false);
    });
  });

  els.paymentMethodBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      setPaymentMethod(btn.dataset.paymentMethod);
    });
  });

  els.amountPresetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      els.transferAmountInput.value = btn.dataset.transferAmount;
      renderTransferPanel();
    });
  });

  els.transferAmountInput.addEventListener('input', () => {
    renderTransferPanel();
  });

  els.walletTransferForm.addEventListener('submit', handleTransferSubmit);

  // Profile Controls
  els.profileForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const cleaned = els.playerNameInput.value.trim();
    if (!cleaned) {
      showToast('Please enter a valid display name.', 'error');
      return;
    }
    state.profile.name = cleaned;
    state.profile.customNameEdited = true;
    saveState();
    showToast('Profile saved!', 'success');
    renderAll();
  });

  els.avatarIconBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      state.profile.avatarIcon = btn.dataset.avatarIcon || 'initial';
      saveState();
      renderProfileTab();
      if (runtime.activeTab === 'scores') renderScoresTab();
    });
  });

  els.avatarColorDots.forEach((dot) => {
    dot.addEventListener('click', () => {
      state.profile.avatarColor = dot.dataset.color;
      saveState();
      renderProfileTab();
      if (runtime.activeTab === 'scores') renderScoresTab();
      if (runtime.inRoom) renderRoomView();
    });
  });

  els.voicePrefToggle.addEventListener('click', toggleVoiceCallout);
  els.soundPrefToggle.addEventListener('click', toggleSoundEffects);
  els.autoDaubPrefToggle.addEventListener('click', toggleAutoDaubDefault);

  els.resetDataBtn.addEventListener('click', () => {
    state = createDefaultPersistedState();
    saveState();
    setGameScreen('landing');
    if (isAuthoritativeServerMode()) {
      roomTransport.send('HELLO', {});
    } else {
      startNewIntermission(false, isRoomLeader());
    }
    showToast('Demo progress reset. Wallet restored to 100 credits.', 'success');
    renderAll();
  });

  window.addEventListener('storage', (e) => {
    if (e.key === STORAGE_KEY) {
      syncPersistedStateFromStorage();
      renderAll();
    }
  });

  window.addEventListener('beforeunload', () => {
    cancelSpeechCallout();
    roomTransport.send('PEER_LEAVE', { peerId: PEER_ID });
    roomTransport.disconnect();
  });
}

/* --------------------------------------------------------------------------
   PWA Installability, Offline Status & Service Worker
   -------------------------------------------------------------------------- */

const pwaState = {
  deferredPrompt: null,
  isInstalled: false,
  isIOS: false,
};

function isRunningStandalone() {
  return (
    (typeof window.matchMedia === 'function' &&
      window.matchMedia('(display-mode: standalone)').matches) ||
    /** @type {{ standalone?: boolean }} */ (window.navigator).standalone === true
  );
}

function updatePWAInstallUI() {
  pwaState.isInstalled = isRunningStandalone();
  const canShowInstall =
    !pwaState.isInstalled && (Boolean(pwaState.deferredPrompt) || pwaState.isIOS);

  if (els.installAppBtn) {
    els.installAppBtn.classList.toggle('hidden', !canShowInstall);
    els.installAppBtn.textContent = pwaState.isIOS && !pwaState.deferredPrompt ? 'Add App' : 'Install';
  }
  if (els.settingsInstallRow) {
    els.settingsInstallRow.classList.toggle('hidden', !canShowInstall);
  }
  if (els.settingsInstallBtn) {
    els.settingsInstallBtn.textContent =
      pwaState.isIOS && !pwaState.deferredPrompt ? 'How to Install' : 'Install';
  }
}

async function triggerPWAInstall() {
  if (pwaState.deferredPrompt) {
    try {
      await pwaState.deferredPrompt.prompt();
      const choice = await pwaState.deferredPrompt.userChoice;
      if (choice && choice.outcome === 'accepted') {
        pwaState.isInstalled = true;
        pwaState.deferredPrompt = null;
        showToast('DIL BINGO installed!', 'success');
      }
    } catch {
      // Ignore user-cancelled or unsupported prompt errors
    }
    updatePWAInstallUI();
    return;
  }
  if (pwaState.isIOS && !pwaState.isInstalled) {
    closeSettingsModal();
    openIosInstallModal();
  }
}

function updateOnlineStatus(showToastChange = false) {
  const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
  if (els.offlineBanner) {
    els.offlineBanner.classList.toggle('hidden', isOnline);
  }
  if (showToastChange) {
    showToast(
      isOnline ? 'Connection restored.' : 'Offline mode active — local cache enabled.',
      isOnline ? 'success' : 'info'
    );
  }
}

function setupPWA() {
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent.toLowerCase() : '';
  pwaState.isIOS = /iphone|ipad|ipod/.test(ua);
  updatePWAInstallUI();
  updateOnlineStatus(false);

  window.addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    pwaState.deferredPrompt = e;
    updatePWAInstallUI();
  });

  window.addEventListener('appinstalled', () => {
    pwaState.isInstalled = true;
    pwaState.deferredPrompt = null;
    updatePWAInstallUI();
  });

  window.addEventListener('online', () => updateOnlineStatus(true));
  window.addEventListener('offline', () => updateOnlineStatus(true));

  const isHttpProtocol =
    typeof window !== 'undefined' &&
    (window.location.protocol === 'http:' || window.location.protocol === 'https:');

  if (isHttpProtocol && 'serviceWorker' in navigator) {
    const registerSW = () => {
      navigator.serviceWorker.register('/service-worker.js').catch(() => {
        // Ignore service worker registration errors in restricted previews
      });
    };
    if (document.readyState === 'complete') {
      registerSW();
    } else {
      window.addEventListener('load', registerSW);
    }
  }
}

function escapeHtml(str) {
  return String(str)
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

/* --------------------------------------------------------------------------
   Telegram Mini App SDK Integration
   -------------------------------------------------------------------------- */

function syncTelegramViewportAndInsets(tg) {
  if (!tg || typeof document === 'undefined') return;
  const rootStyle = document.documentElement.style;

  if (typeof tg.viewportStableHeight === 'number' && tg.viewportStableHeight > 0) {
    rootStyle.setProperty('--tg-viewport-stable-height', `${tg.viewportStableHeight}px`);
  }

  const safeTop = Number(tg.safeAreaInset?.top || 0);
  const safeBottom = Number(tg.safeAreaInset?.bottom || 0);
  const contentTop = Number(tg.contentSafeAreaInset?.top || 0);
  const contentBottom = Number(tg.contentSafeAreaInset?.bottom || 0);

  if (safeTop > 0) rootStyle.setProperty('--tg-safe-area-inset-top', `${safeTop}px`);
  if (safeBottom > 0) rootStyle.setProperty('--tg-safe-area-inset-bottom', `${safeBottom}px`);
  if (contentTop > 0) rootStyle.setProperty('--tg-content-safe-area-inset-top', `${contentTop}px`);
  if (contentBottom > 0) {
    rootStyle.setProperty('--tg-content-safe-area-inset-bottom', `${contentBottom}px`);
  }
}

function setupTelegramMiniApp() {
  const tg = getTelegramWebApp();
  if (!tg) return;

  try {
    if (typeof tg.ready === 'function') tg.ready();
    if (typeof tg.expand === 'function') tg.expand();
    if (typeof tg.disableVerticalSwipes === 'function') tg.disableVerticalSwipes();
    if (typeof tg.setHeaderColor === 'function') tg.setHeaderColor(TELEGRAM_THEME_COLOR);
    if (typeof tg.setBackgroundColor === 'function') tg.setBackgroundColor(TELEGRAM_THEME_COLOR);
    if (typeof tg.setBottomBarColor === 'function') tg.setBottomBarColor(TELEGRAM_THEME_COLOR);
  } catch {
    // Ignore unsupported Telegram WebApp client methods
  }

  syncTelegramViewportAndInsets(tg);

  if (typeof tg.onEvent === 'function') {
    const onMetricsChanged = () => syncTelegramViewportAndInsets(tg);
    try {
      tg.onEvent('viewportChanged', onMetricsChanged);
      tg.onEvent('safeAreaChanged', onMetricsChanged);
      tg.onEvent('contentSafeAreaChanged', onMetricsChanged);
    } catch {
      // Ignore event subscription errors on older Telegram clients
    }
  }

  const liveTgProfile = getTelegramUserProfile(tg);
  if (liveTgProfile) {
    state.profile.playerId = liveTgProfile.playerId;
    state.profile.telegramId = liveTgProfile.telegramId;
    if (!state.profile.customNameEdited || state.profile.name === 'You') {
      state.profile.name = liveTgProfile.displayName;
    }
    saveState();
  }
}

/* --------------------------------------------------------------------------
   Boot Application
   -------------------------------------------------------------------------- */

function init() {
  setupTelegramMiniApp();
  renderPatternShapeCards(els.rulesPatternShapesStrip);
  renderPatternShapeCards(els.livePatternShapesStrip);
  roomTransport.connect();
  const existingSnap = readSharedRoomSnapshot();
  if (existingSnap && Date.now() - (existingSnap.leaderHeartbeatAt || 0) < 4000) {
    applySharedRoomSnapshot(existingSnap);
  } else {
    startNewIntermission(false, true);
  }

  bindEvents();
  setupPWA();
  startRoomHeartbeat();
  roomTransport.send('HELLO', {});
  renderAll();
}

init();
