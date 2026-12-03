import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { createBotAdminService, isAdminTelegramConfigured } from './telegram-admin-bot.js';

try {
  await import('dotenv/config');
} catch {
  // Continue safely if dotenv is not installed
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const MAX_PLAYERS = 300;
const INTERMISSION_SECONDS = 45;
const AUTO_DRAW_MS = 3500;
const TOTAL_CARTELLAS = 300;
const DERASH_PAYOUT_RATE = 0.8; // 80% of total placed stakes (20% house fee)
const FREE_CELL_INDEX = 12;
const ALLOWED_STAKES = new Set([10, 25, 50]);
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

/* --------------------------------------------------------------------------
   Static File Serving (Frontend + PWA Assets)
   -------------------------------------------------------------------------- */

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
};

const ROOT_ALLOWLIST = new Map([
  ['/', 'index.html'],
  ['/index.html', 'index.html'],
  ['/style.css', 'style.css'],
  ['/app.js', 'app.js'],
]);

const PUBLIC_DIR = path.resolve(__dirname, 'public');
const DIST_DIR = path.resolve(__dirname, 'dist');

function resolveSafeStaticFile(urlPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(urlPathname);
  } catch {
    return null;
  }

  if (decoded.includes('\0')) return null;

  const distIndex = path.join(DIST_DIR, 'index.html');
  const preferDist =
    process.env.NODE_ENV === 'production' &&
    fs.existsSync(distIndex) &&
    fs.statSync(distIndex).isFile();

  const relative = decoded.replace(/^\/+/, '');

  if (preferDist) {
    if (decoded === '/' || decoded === '/index.html') {
      return distIndex;
    }

    if (relative) {
      const distCandidate = path.resolve(DIST_DIR, relative);
      if (
        distCandidate.startsWith(DIST_DIR + path.sep) &&
        fs.existsSync(distCandidate) &&
        fs.statSync(distCandidate).isFile()
      ) {
        return distCandidate;
      }

      const publicCandidate = path.resolve(PUBLIC_DIR, relative);
      if (
        publicCandidate.startsWith(PUBLIC_DIR + path.sep) &&
        fs.existsSync(publicCandidate) &&
        fs.statSync(publicCandidate).isFile()
      ) {
        return publicCandidate;
      }
    }

    if (!path.extname(decoded)) {
      return distIndex;
    }

    return null;
  }

  // Serve root entry & core vanilla frontend files directly when present (dev/non-dist Docker)
  const rootTarget = ROOT_ALLOWLIST.get(decoded);
  if (rootTarget) {
    const candidate = path.resolve(__dirname, rootTarget);
    if (fs.existsSync(candidate) && fs.statSync(candidate).isFile()) {
      return candidate;
    }
  }

  // Serve PWA manifest, service worker, icons, and assets from public/
  if (relative) {
    const publicCandidate = path.resolve(PUBLIC_DIR, relative);
    if (
      publicCandidate.startsWith(PUBLIC_DIR + path.sep) &&
      fs.existsSync(publicCandidate) &&
      fs.statSync(publicCandidate).isFile()
    ) {
      return publicCandidate;
    }

    // Fallback to built assets in dist/ if present
    const distCandidate = path.resolve(DIST_DIR, relative);
    if (
      distCandidate.startsWith(DIST_DIR + path.sep) &&
      fs.existsSync(distCandidate) &&
      fs.statSync(distCandidate).isFile()
    ) {
      return distCandidate;
    }
  }

  return null;
}

/* --------------------------------------------------------------------------
   Deterministic Cartella Generator (1–300) & Winning Pattern Verification
   -------------------------------------------------------------------------- */

const cartellaCache = new Map();

function mulberry32(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getCartellaGrid(id) {
  const cached = cartellaCache.get(id);
  if (cached) return cached;

  const rng = mulberry32(id * 2654435761 + 104729);
  const ranges = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75],
  ];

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

const TWO_LINES_FALLBACK_DEF = {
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

const SINGLE_LINE_FALLBACK_DEF = {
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

function getCalledCellIndices(grid, calledSet) {
  const indices = new Set();
  for (let r = 0; r < 5; r++) {
    for (let c = 0; c < 5; c++) {
      const idx = r * 5 + c;
      const val = grid[r][c];
      if (idx === FREE_CELL_INDEX && val === 'FREE') {
        indices.add(idx);
      } else if (typeof val === 'number' && calledSet.has(val)) {
        indices.add(idx);
      }
    }
  }
  return indices;
}

function resolveVerifiedMarkedIndices(grid, calledSet, markedCells) {
  const calledIndices = getCalledCellIndices(grid, calledSet);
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
   Authoritative Multiplayer Room Engine
   -------------------------------------------------------------------------- */

const room = {
  roomNumber: 104,
  phase: 'INTERMISSION',
  intermissionEndsAt: Date.now() + INTERMISSION_SECONDS * 1000,
  nextDrawAt: 0,
  lastCrowdTickAt: Date.now(),
  lastSecondBroadcast: INTERMISSION_SECONDS,
  drawDeck: [],
  calledNumbers: [],
  calledSet: new Set(),
  takenEntries: new Map(),
  playerCartellas: new Map(),
  roundConcluded: false,
  lastWinner: null,
};

function sanitizePlayerName(raw) {
  const cleaned = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  return cleaned ? cleaned.slice(0, 24) : 'Player';
}

function sanitizePlayerId(raw) {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80) return null;
  return trimmed;
}

function getPlayersCount() {
  return Math.min(MAX_PLAYERS, room.takenEntries.size);
}

function getRealHumanEntries() {
  const humans = [];
  for (const entry of room.takenEntries.values()) {
    if (!entry.isBot) humans.push(entry);
  }
  return humans;
}

function getServerDerashPool() {
  let totalPool = 0;
  for (const entry of room.takenEntries.values()) {
    totalPool += entry.stake;
  }
  return Math.round(totalPool * DERASH_PAYOUT_RATE);
}

function pickAvailableCartellaId() {
  if (room.takenEntries.size >= TOTAL_CARTELLAS) return null;
  for (let attempt = 0; attempt < 150; attempt++) {
    const candidate = Math.floor(Math.random() * TOTAL_CARTELLAS) + 1;
    if (!room.takenEntries.has(candidate)) {
      return candidate;
    }
  }
  for (let id = 1; id <= TOTAL_CARTELLAS; id++) {
    if (!room.takenEntries.has(id)) return id;
  }
  return null;
}

function seedInitialCrowd() {
  const targetCount = 120 + Math.floor(Math.random() * 45);
  for (let i = 0; i < targetCount; i++) {
    const id = pickAvailableCartellaId();
    if (!id) break;
    room.takenEntries.set(id, {
      cartellaId: id,
      stake: 10,
      playerId: `crowd-${id}`,
      playerName: BOT_WINNER_NAMES[id % BOT_WINNER_NAMES.length],
      isBot: true,
    });
  }
}

function serializeRoomSyncPayload() {
  const now = Date.now();
  const remainingSeconds =
    room.phase === 'INTERMISSION'
      ? Math.max(0, Math.ceil((room.intermissionEndsAt - now) / 1000))
      : 0;

  return {
    roomNumber: room.roomNumber,
    phase: room.phase,
    remainingSeconds,
    intermissionEndsAt: room.intermissionEndsAt,
    nextDrawAt: room.nextDrawAt,
    playersCount: getPlayersCount(),
    maxPlayers: MAX_PLAYERS,
    derashPool: getServerDerashPool(),
    // Privacy rule: expose only taken cartella numbers, never owner identities or rosters
    takenCartellas: Array.from(room.takenEntries.keys()),
    calledNumbers: [...room.calledNumbers],
    roundConcluded: room.roundConcluded,
    lastWinner: room.lastWinner,
  };
}

let wss;

function sendPacket(ws, type, payload) {
  if (!ws || ws.readyState !== WebSocket.OPEN) return;
  ws.send(
    JSON.stringify({
      type,
      payload,
      senderId: 'server',
      msgId: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      sentAt: Date.now(),
    })
  );
}

function broadcastPacket(type, payload, excludeWs = null) {
  if (!wss) return;
  const packet = JSON.stringify({
    type,
    payload,
    senderId: 'server',
    msgId: `srv-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    sentAt: Date.now(),
  });
  for (const client of wss.clients) {
    if (client !== excludeWs && client.readyState === WebSocket.OPEN) {
      client.send(packet);
    }
  }
}

function startNewIntermission(incrementRound) {
  if (incrementRound) {
    room.roomNumber += 1;
  }
  room.phase = 'INTERMISSION';
  room.intermissionEndsAt = Date.now() + INTERMISSION_SECONDS * 1000;
  room.nextDrawAt = 0;
  room.lastCrowdTickAt = Date.now();
  room.lastSecondBroadcast = INTERMISSION_SECONDS;
  room.drawDeck = [];
  room.calledNumbers = [];
  room.calledSet = new Set();
  room.takenEntries = new Map();
  room.playerCartellas = new Map();
  room.roundConcluded = false;

  seedInitialCrowd();
  broadcastPacket('ROOM_SYNC', serializeRoomSyncPayload());
}

function startLiveRound() {
  if (room.phase === 'LIVE') return;
  room.phase = 'LIVE';
  room.calledNumbers = [];
  room.calledSet = new Set();
  room.roundConcluded = false;
  room.nextDrawAt = Date.now() + AUTO_DRAW_MS;

  const deck = Array.from({ length: 75 }, (_, i) => i + 1);
  for (let i = deck.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [deck[i], deck[j]] = [deck[j], deck[i]];
  }
  room.drawDeck = deck;

  broadcastPacket('ROOM_SYNC', serializeRoomSyncPayload());
}

function concludeRoundOnServer({ winnerPeerId, winnerName, cartellaId, winningLine, derashPrize }) {
  if (room.roundConcluded) return;
  room.roundConcluded = true;

  const nextEndsAt = Date.now() + INTERMISSION_SECONDS * 1000;
  const patternName = winningLine.patternName || winningLine.label;
  room.lastWinner = {
    roundNumber: room.roomNumber,
    winnerName,
    cartellaId,
    pot: derashPrize,
    lineLabel: winningLine.label,
    patternName,
  };

  broadcastPacket('ROUND_WINNER', {
    roomNumber: room.roomNumber,
    patternName,
    winnerPeerId,
    winnerName,
    cartellaId,
    winningLine,
    derashPrize,
    nextIntermissionEndsAt: nextEndsAt,
  });

  botAdminService.recordRoundWinner({
    winnerPeerId,
    winnerName,
    cartellaId,
    pot: derashPrize,
    patternName,
    isBot: winnerPeerId === 'bot',
  });

  startNewIntermission(true);
}

function resolveGuaranteedServerWinner() {
  if (room.roundConcluded) return;
  const humanEntries = getRealHumanEntries();

  // Real-Player Priority: if >= 1 real player joined, a real player MUST win
  if (humanEntries.length > 0) {
    let bestHuman = humanEntries[0];
    let bestLinesCount = -1;
    let bestProgress = -1;
    let bestLine = null;

    for (const entry of humanEntries) {
      const grid = getCartellaGrid(entry.cartellaId);
      const claim = validateBingoClaim({
        cartellaId: entry.cartellaId,
        markedCells: null,
        calledNumbers: room.calledNumbers,
        isBot: false,
      });
      const progress = getCalledCellIndices(grid, room.calledSet).size;
      const linesCount = claim.completedLinesCount;

      if (claim.valid && claim.winningLine) {
        if (
          !bestLine ||
          linesCount > bestLinesCount ||
          (linesCount === bestLinesCount && progress > bestProgress)
        ) {
          bestHuman = entry;
          bestLinesCount = linesCount;
          bestProgress = progress;
          bestLine = claim.winningLine;
        }
      } else if (
        !bestLine &&
        (linesCount > bestLinesCount || (linesCount === bestLinesCount && progress > bestProgress))
      ) {
        bestHuman = entry;
        bestLinesCount = linesCount;
        bestProgress = progress;
      }
    }

    const derashPrize = Math.max(
      Math.round(bestHuman.stake * DERASH_PAYOUT_RATE),
      getServerDerashPool()
    );

    concludeRoundOnServer({
      winnerPeerId: bestHuman.playerId,
      winnerName: bestHuman.playerName,
      cartellaId: bestHuman.cartellaId,
      winningLine: bestLine || SINGLE_LINE_FALLBACK_DEF,
      derashPrize,
    });
    return;
  }

  // Zero real players: bot may ONLY win with Two Lines (TWO_LINES)
  let bestBot = null;
  let bestBotLines = -1;
  let bestBotProgress = -1;
  let bestBotLine = null;

  for (const entry of room.takenEntries.values()) {
    const grid = getCartellaGrid(entry.cartellaId);
    const claim = validateBingoClaim({
      cartellaId: entry.cartellaId,
      markedCells: null,
      calledNumbers: room.calledNumbers,
      isBot: true,
    });
    const progress = getCalledCellIndices(grid, room.calledSet).size;
    const linesCount = claim.completedLinesCount;

    if (claim.valid && claim.winningLine) {
      if (
        !bestBotLine ||
        linesCount > bestBotLines ||
        (linesCount === bestBotLines && progress > bestBotProgress)
      ) {
        bestBot = entry;
        bestBotLines = linesCount;
        bestBotProgress = progress;
        bestBotLine = claim.winningLine;
      }
    } else if (
      !bestBotLine &&
      (linesCount > bestBotLines || (linesCount === bestBotLines && progress > bestBotProgress))
    ) {
      bestBot = entry;
      bestBotLines = linesCount;
      bestBotProgress = progress;
    }
  }

  concludeRoundOnServer({
    winnerPeerId: 'bot',
    winnerName: bestBot ? bestBot.playerName : BOT_WINNER_NAMES[0],
    cartellaId: bestBot ? bestBot.cartellaId : 1,
    winningLine: bestBotLine || TWO_LINES_FALLBACK_DEF,
    derashPrize: getServerDerashPool(),
  });
}

function drawNextServerBall() {
  if (room.phase !== 'LIVE' || room.roundConcluded) return;

  if (room.drawDeck.length === 0) {
    resolveGuaranteedServerWinner();
    return;
  }

  const nextNum = room.drawDeck.shift();
  room.calledNumbers.push(nextNum);
  room.calledSet.add(nextNum);
  room.nextDrawAt = Date.now() + AUTO_DRAW_MS;
  botAdminService.recordBallDrawn();

  broadcastPacket('BALL_DRAWN', {
    roomNumber: room.roomNumber,
    num: nextNum,
    calledNumbers: [...room.calledNumbers],
    nextDrawAt: room.nextDrawAt,
    remainingBalls: room.drawDeck.length,
  });

  // Real-Player Priority: bots never win when at least one real player is in the round.
  // When 0 real players are in the round, a bot ONLY wins upon completing TWO LINES (TWO_LINES).
  const humanEntries = getRealHumanEntries();
  if (humanEntries.length === 0 && room.calledNumbers.length >= 8) {
    for (const entry of room.takenEntries.values()) {
      if (!entry.isBot) continue;
      const botValidation = validateBingoClaim({
        cartellaId: entry.cartellaId,
        markedCells: null,
        calledNumbers: room.calledNumbers,
        isBot: true,
      });
      if (botValidation.valid && botValidation.winningLine) {
        concludeRoundOnServer({
          winnerPeerId: 'bot',
          winnerName: entry.playerName,
          cartellaId: entry.cartellaId,
          winningLine: botValidation.winningLine,
          derashPrize: getServerDerashPool(),
        });
        return;
      }
    }
  }

  if (room.drawDeck.length === 0) {
    setTimeout(() => {
      if (room.phase === 'LIVE' && !room.roundConcluded) {
        resolveGuaranteedServerWinner();
      }
    }, 1500);
  }
}

function handleClientMessage(ws, rawData) {
  let msg;
  try {
    msg = JSON.parse(rawData);
  } catch {
    return;
  }
  if (!msg || typeof msg.type !== 'string') return;

  const payload = msg.payload && typeof msg.payload === 'object' ? msg.payload : {};

  switch (msg.type) {
    case 'HELLO': {
      const pid = sanitizePlayerId(payload.playerId || msg.senderId);
      if (pid) {
        ws.playerId = pid;
        botAdminService.upsertPlayerFromWebSocket({
          playerId: pid,
          playerName: sanitizePlayerName(payload.playerName),
          username: typeof payload.username === 'string' ? payload.username : '',
        });
        const pendingGrants = botAdminService.getPendingGrantsForPlayer(pid);
        if (pendingGrants.length > 0) {
          sendPacket(ws, 'VIRTUAL_CREDITS_GRANTED', { grants: pendingGrants });
        }
      }
      sendPacket(ws, 'ROOM_SYNC', serializeRoomSyncPayload());
      break;
    }

    case 'CREDITS_ACK': {
      const pid = ws.playerId || sanitizePlayerId(msg.senderId);
      const grantIds = Array.isArray(payload.grantIds) ? payload.grantIds : [];
      if (pid && grantIds.length > 0) {
        botAdminService.acknowledgeGrantsForPlayer(pid, grantIds);
      }
      break;
    }

    case 'LOCK_CARTELLA':
    case 'CARD_PLACED': {
      const cartellaId = Number(payload.cartellaId);
      const stake = Number(payload.stake);
      const playerId = sanitizePlayerId(payload.playerId || payload.peerId || msg.senderId);
      const playerName = sanitizePlayerName(payload.playerName);

      if (!playerId) {
        sendPacket(ws, 'LOCK_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          stake,
          reason: 'Invalid player session ID.',
        });
        return;
      }

      ws.playerId = playerId;
      botAdminService.upsertPlayerFromWebSocket({
        playerId,
        playerName,
        username: typeof payload.username === 'string' ? payload.username : '',
      });

      if (botAdminService.isPlayerRestricted(playerId)) {
        sendPacket(ws, 'LOCK_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          stake,
          reason: 'Your account is currently restricted by the Super Admin.',
        });
        return;
      }

      if (room.phase !== 'INTERMISSION') {
        sendPacket(ws, 'LOCK_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          stake,
          reason: 'Round is already live. Wait for the next 45s intermission.',
        });
        return;
      }

      if (!Number.isInteger(cartellaId) || cartellaId < 1 || cartellaId > TOTAL_CARTELLAS) {
        sendPacket(ws, 'LOCK_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          stake,
          reason: 'Invalid cartella number (must be 1–300).',
        });
        return;
      }

      if (!ALLOWED_STAKES.has(stake)) {
        sendPacket(ws, 'LOCK_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          stake,
          reason: 'Invalid stake tier.',
        });
        return;
      }

      const existingCard = room.playerCartellas.get(playerId);
      if (existingCard !== undefined) {
        sendPacket(ws, 'LOCK_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          stake,
          existingCartellaId: existingCard,
          reason: `You already locked Cartella #${existingCard} for this round.`,
        });
        return;
      }

      const currentHolder = room.takenEntries.get(cartellaId);
      if (currentHolder && !currentHolder.isBot) {
        sendPacket(ws, 'LOCK_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          stake,
          reason: `Cartella #${cartellaId} was just taken by another player.`,
        });
        return;
      }

      if (!currentHolder && room.takenEntries.size >= MAX_PLAYERS) {
        for (const [key, entry] of room.takenEntries.entries()) {
          if (entry.isBot) {
            room.takenEntries.delete(key);
            break;
          }
        }
      }

      if (!room.takenEntries.has(cartellaId) && room.takenEntries.size >= MAX_PLAYERS) {
        sendPacket(ws, 'LOCK_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          stake,
          reason: 'Room is at full 300-player capacity.',
        });
        return;
      }

      room.takenEntries.set(cartellaId, {
        cartellaId,
        stake,
        playerId,
        playerName,
        isBot: false,
      });
      room.playerCartellas.set(playerId, cartellaId);
      botAdminService.recordCartellaLocked({ playerId, stake, isBot: false });

      sendPacket(ws, 'LOCK_CONFIRMED', {
        roomNumber: room.roomNumber,
        cartellaId,
        stake,
        playerId,
      });
      broadcastPacket('ROOM_SYNC', serializeRoomSyncPayload());
      break;
    }

    case 'CLAIM_BINGO':
    case 'BINGO_CLAIMED': {
      const cartellaId = Number(payload.cartellaId);
      const playerId = sanitizePlayerId(
        payload.playerId || payload.winnerPeerId || msg.senderId
      );
      const playerName = sanitizePlayerName(payload.playerName || payload.winnerName);

      if (room.phase !== 'LIVE' || room.roundConcluded) {
        sendPacket(ws, 'CLAIM_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          reason: 'This round has already concluded.',
        });
        return;
      }

      if (!playerId || room.playerCartellas.get(playerId) !== cartellaId) {
        sendPacket(ws, 'CLAIM_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          reason: 'Cartella ownership could not be verified for this round.',
        });
        return;
      }

      const entry = room.takenEntries.get(cartellaId);
      if (!entry || entry.playerId !== playerId) {
        sendPacket(ws, 'CLAIM_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          reason: 'Cartella entry not found in active round.',
        });
        return;
      }

      if (entry.isBot && getRealHumanEntries().length > 0) {
        sendPacket(ws, 'CLAIM_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          reason: 'Real players have priority in this round.',
        });
        return;
      }

      const rawMarked = Array.isArray(payload.markedIndices)
        ? payload.markedIndices
        : Array.isArray(payload.markedCells)
          ? payload.markedCells
          : null;

      const validation = validateBingoClaim({
        cartellaId,
        markedCells: rawMarked,
        calledNumbers: room.calledNumbers,
        isBot: Boolean(entry.isBot),
      });

      if (!validation.valid || !validation.winningLine) {
        sendPacket(ws, 'CLAIM_REJECTED', {
          roomNumber: room.roomNumber,
          cartellaId,
          reason:
            'No valid winning BINGO pattern completed on called numbers (all pattern numbers must be drawn).',
        });
        return;
      }

      const derashPrize = Math.max(
        Math.round(entry.stake * DERASH_PAYOUT_RATE),
        getServerDerashPool()
      );

      concludeRoundOnServer({
        winnerPeerId: playerId,
        winnerName: playerName || entry.playerName,
        cartellaId,
        winningLine: validation.winningLine,
        derashPrize,
      });
      break;
    }

    case 'REACTION': {
      const now = Date.now();
      if (ws.lastReactionAt && now - ws.lastReactionAt < 300) return;
      ws.lastReactionAt = now;

      const reactionRaw = typeof payload.reaction === 'string' ? payload.reaction.trim() : '';
      if (!reactionRaw) return;
      const reaction = reactionRaw.slice(0, 24);

      broadcastPacket(
        'REACTION',
        {
          roomNumber: room.roomNumber,
          reaction,
        },
        ws
      );
      break;
    }

    default:
      break;
  }
}

/* --------------------------------------------------------------------------
   HTTP + WebSocket Server Bootstrap (Port 3000)
   -------------------------------------------------------------------------- */

const server = http.createServer((req, res) => {
  if (!req.url) {
    res.writeHead(400);
    res.end('Bad Request');
    return;
  }

  let pathname = '/';
  try {
    pathname = new URL(req.url, 'http://localhost').pathname;
  } catch {
    res.writeHead(400);
    res.end('Invalid URL');
    return;
  }

  captureWebAppUrlFromHeaders(req.headers);

  if (
    (req.method === 'GET' || req.method === 'HEAD') &&
    (pathname === '/health' || pathname === '/api/health' || pathname === '/api/server-status')
  ) {
    const body = JSON.stringify(getServerStatusPayload());
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return;
  }

  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Method Not Allowed');
    return;
  }

  const filePath = resolveSafeStaticFile(pathname);
  if (!filePath) {
    res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }

  const ext = path.extname(filePath).toLowerCase();
  const baseName = path.basename(filePath).toLowerCase();
  const contentType =
    baseName === 'manifest.json'
      ? 'application/manifest+json; charset=utf-8'
      : MIME_TYPES[ext] || 'application/octet-stream';

  fs.readFile(filePath, (err, content) => {
    if (err) {
      res.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Internal Server Error');
      return;
    }
    res.writeHead(200, {
      'Content-Type': contentType,
      'X-Content-Type-Options': 'nosniff',
      'Cache-Control': ext === '.html' || path.basename(filePath) === 'service-worker.js' ? 'no-cache' : 'public, max-age=3600',
    });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    res.end(content);
  });
});

wss = new WebSocketServer({
  noServer: true,
  maxPayload: 16 * 1024,
});

server.on('upgrade', (request, socket, head) => {
  let pathname = '/';
  try {
    pathname = new URL(request.url || '/', 'http://localhost').pathname;
  } catch {
    socket.destroy();
    return;
  }

  if (pathname === '/' || pathname === '/ws') {
    wss.handleUpgrade(request, socket, head, (ws) => {
      wss.emit('connection', ws, request);
    });
  } else {
    socket.destroy();
  }
});

wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => {
    ws.isAlive = true;
  });

  sendPacket(ws, 'ROOM_SYNC', serializeRoomSyncPayload());

  ws.on('message', (data) => {
    handleClientMessage(ws, data.toString());
  });
});

seedInitialCrowd();

const roomTickInterval = setInterval(() => {
  const now = Date.now();
  if (room.phase === 'INTERMISSION') {
    const remainingMs = Math.max(0, room.intermissionEndsAt - now);
    const remainingSec = Math.ceil(remainingMs / 1000);

    let crowdChanged = false;
    if (remainingMs > 800 && now - room.lastCrowdTickAt >= 1200 && getPlayersCount() < 270) {
      room.lastCrowdTickAt = now;
      const burst = 1 + Math.floor(Math.random() * 2);
      for (let i = 0; i < burst; i++) {
        const id = pickAvailableCartellaId();
        if (id) {
          room.takenEntries.set(id, {
            cartellaId: id,
            stake: 10,
            playerId: `crowd-${id}`,
            playerName: BOT_WINNER_NAMES[id % BOT_WINNER_NAMES.length],
            isBot: true,
          });
          crowdChanged = true;
        }
      }
    }

    if (remainingMs <= 0) {
      startLiveRound();
    } else if (crowdChanged || remainingSec !== room.lastSecondBroadcast) {
      room.lastSecondBroadcast = remainingSec;
      if (crowdChanged || remainingSec % 5 === 0) {
        broadcastPacket('ROOM_SYNC', serializeRoomSyncPayload());
      }
    }
  } else if (room.phase === 'LIVE' && !room.roundConcluded) {
    if (now >= room.nextDrawAt) {
      drawNextServerBall();
    }
  }
}, 500);

const wsKeepaliveInterval = setInterval(() => {
  for (const client of wss.clients) {
    if (client.isAlive === false) {
      client.terminate();
      continue;
    }
    client.isAlive = false;
    client.ping();
  }
}, 30000);

/* --------------------------------------------------------------------------
   Runtime Environment Inspection, Diagnostics & Telegram Bot Launcher
   -------------------------------------------------------------------------- */

let discoveredForwardedWebAppUrl = null;
const lastSeenForwardedInfo = {
  proto: null,
  host: null,
  isPreviewProxy: false,
};

const BLOCKED_TELEGRAM_DOMAINS = new Set([
  'google.com',
  'bing.com',
  'yahoo.com',
  'duckduckgo.com',
  'localhost',
]);

function isAuthenticatedPreviewHost(hostname) {
  if (typeof hostname !== 'string') return false;
  return /^ais-dev-.*\.run\.app$/i.test(hostname.trim());
}

function isSafePublicTelegramHost(hostname) {
  if (!hostname || hostname.length > 253) return false;
  if (!/^[a-zA-Z0-9.-]+$/.test(hostname)) return false;
  const lower = hostname.toLowerCase();
  if (
    lower === '0.0.0.0' ||
    lower.endsWith('.local') ||
    lower.endsWith('.internal') ||
    lower.startsWith('127.') ||
    lower.startsWith('10.') ||
    lower.startsWith('169.254.') ||
    lower.startsWith('192.168.') ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(lower) ||
    isAuthenticatedPreviewHost(lower)
  ) {
    return false;
  }
  for (const blocked of BLOCKED_TELEGRAM_DOMAINS) {
    if (lower === blocked || lower.endsWith(`.${blocked}`)) {
      return false;
    }
  }
  return lower.includes('.');
}

function parseRawHttpUrl(rawUrl, defaultScheme = 'https') {
  if (typeof rawUrl !== 'string') return null;
  let candidate = rawUrl.trim();
  if (!candidate || candidate.startsWith('MY_')) return null;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(candidate)) {
    candidate = `${defaultScheme}://${candidate}`;
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return null;
    return parsed;
  } catch {
    return null;
  }
}

function normalizePublicWebAppUrl(rawUrl, defaultScheme = 'https') {
  const parsed = parseRawHttpUrl(rawUrl, defaultScheme);
  if (!parsed || parsed.protocol !== 'https:') return null;
  if (!isSafePublicTelegramHost(parsed.hostname)) return null;
  return parsed.origin;
}

function captureWebAppUrlFromHeaders(headers) {
  if (!headers) return;
  const rawProto =
    typeof headers['x-forwarded-proto'] === 'string'
      ? headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase()
      : '';
  const rawHost =
    typeof headers['x-forwarded-host'] === 'string'
      ? headers['x-forwarded-host'].split(',')[0].trim()
      : typeof headers.host === 'string'
        ? headers.host.split(',')[0].trim()
        : '';

  if (rawProto) lastSeenForwardedInfo.proto = rawProto;
  if (rawHost && !/[\s/?#@\\]/.test(rawHost)) {
    lastSeenForwardedInfo.host = rawHost;
    try {
      const hostOnly = new URL(`https://${rawHost}`).hostname;
      if (isAuthenticatedPreviewHost(hostOnly) || (rawProto && rawProto !== 'https')) {
        lastSeenForwardedInfo.isPreviewProxy = true;
      }
    } catch {
      // Ignore malformed host
    }
  }

  if (discoveredForwardedWebAppUrl || rawProto !== 'https' || !rawHost || /[\s/?#@\\]/.test(rawHost)) {
    return;
  }
  try {
    const parsed = new URL(`https://${rawHost}`);
    if (!isSafePublicTelegramHost(parsed.hostname)) return;
    discoveredForwardedWebAppUrl = parsed.origin;
    lastSeenForwardedInfo.isPreviewProxy = false;
  } catch {
    // Ignore malformed forwarded headers
  }
}

function resolveTelegramWebAppUrl() {
  return (
    normalizePublicWebAppUrl(process.env.WEBAPP_URL) ||
    normalizePublicWebAppUrl(process.env.RENDER_EXTERNAL_URL) ||
    normalizePublicWebAppUrl(process.env.RAILWAY_PUBLIC_DOMAIN) ||
    normalizePublicWebAppUrl(process.env.KOYEB_PUBLIC_DOMAIN) ||
    normalizePublicWebAppUrl(process.env.SERVICE_URL) ||
    normalizePublicWebAppUrl(process.env.CLOUD_RUN_URL) ||
    normalizePublicWebAppUrl(process.env.APP_URL) ||
    discoveredForwardedWebAppUrl
  );
}

function inspectRuntimeEnvironment() {
  const platform =
    process.env.RENDER || process.env.RENDER_EXTERNAL_URL
      ? 'render'
      : process.env.RAILWAY_PUBLIC_DOMAIN || process.env.RAILWAY_ENVIRONMENT
        ? 'railway'
        : process.env.KOYEB_PUBLIC_DOMAIN || process.env.KOYEB_APP_NAME
          ? 'koyeb'
          : process.env.K_SERVICE || process.env.CLOUD_RUN_URL || parseRawHttpUrl(process.env.APP_URL)
            ? 'cloud-run'
            : 'local';

  const publicUrl = resolveTelegramWebAppUrl();
  const parsedAppUrl = parseRawHttpUrl(process.env.APP_URL);
  const isAuthenticatedPreview = Boolean(
    (parsedAppUrl && isAuthenticatedPreviewHost(parsedAppUrl.hostname)) ||
      lastSeenForwardedInfo.isPreviewProxy
  );

  const hostMode = publicUrl
    ? 'public-https'
    : isAuthenticatedPreview || (lastSeenForwardedInfo.proto && lastSeenForwardedInfo.proto !== 'https')
      ? 'preview-or-proxy'
      : 'local';

  const telegramBotConfigured = Boolean(
    typeof process.env.TELEGRAM_BOT_TOKEN === 'string' &&
      process.env.TELEGRAM_BOT_TOKEN.trim()
  );

  return {
    port: PORT,
    host: HOST,
    platform,
    hostMode,
    hasPublicHttpsUrl: Boolean(publicUrl),
    publicUrl,
    telegramBotConfigured,
  };
}

function getRoomSecondsLeft() {
  const now = Date.now();
  if (room.phase === 'INTERMISSION') {
    return Math.max(0, Math.ceil((room.intermissionEndsAt - now) / 1000));
  }
  if (room.roundConcluded || room.nextDrawAt <= 0) {
    return 0;
  }
  return Math.max(0, Math.ceil((room.nextDrawAt - now) / 1000));
}

function getServerStatusPayload() {
  const envInfo = inspectRuntimeEnvironment();
  const derash = getServerDerashPool();
  return {
    status: 'ok',
    app: 'DIL BINGO',
    uptime: process.uptime(),
    port: envInfo.port,
    host: envInfo.host,
    platform: envInfo.platform,
    hostMode: envInfo.hostMode,
    hasPublicHttpsUrl: envInfo.hasPublicHttpsUrl,
    publicUrl: envInfo.publicUrl,
    telegramBotConfigured: envInfo.telegramBotConfigured,
    adminConfigured: isAdminTelegramConfigured(),
    roomNumber: room.roomNumber,
    phase: room.phase,
    secondsLeft: getRoomSecondsLeft(),
    playersCount: getPlayersCount(),
    maxPlayers: MAX_PLAYERS,
    derash,
    derashPool: derash,
  };
}

function logStartupDiagnostics() {
  const diag = inspectRuntimeEnvironment();
  console.log(
    [
      `[DIL BINGO] Runtime Diagnostics:`,
      `bind=http://${diag.host}:${diag.port}`,
      `platform=${diag.platform}`,
      `hostMode=${diag.hostMode}`,
      `publicUrl=${diag.publicUrl || 'none'}`,
      `telegramBotToken=${diag.telegramBotConfigured ? 'configured' : 'not-set'}`,
      `adminTelegramId=${isAdminTelegramConfigured() ? 'configured' : 'not-set'}`,
    ].join(' | ')
  );
  if (!diag.hasPublicHttpsUrl) {
    console.log(
      diag.hostMode === 'preview-or-proxy'
        ? '[DIL BINGO] Hint: Authenticated preview/proxy detected without a public https:// WEBAPP_URL. Deploy to Cloud Run or set WEBAPP_URL to a public https:// domain for Telegram Mini App launch.'
        : diag.platform === 'cloud-run'
          ? '[DIL BINGO] Hint: Cloud Run container ready; public https:// URL will auto-detect from incoming HTTPS traffic or WEBAPP_URL.'
          : '[DIL BINGO] Hint: Local mode active. Publish to Cloud Run or set a public https:// WEBAPP_URL to enable Telegram Mini App launching.'
    );
  }
}

function getTelegramRoomStatusMessage() {
  const secondsLeft = getRoomSecondsLeft();
  const phaseLabel = room.phase === 'INTERMISSION' ? '45s Intermission' : 'Live Game';
  const playersCount = getPlayersCount();
  const derashPool = getServerDerashPool().toLocaleString('en-US');

  return [
    `DIL BINGO · Room #${room.roomNumber}`,
    `Phase: ${phaseLabel} (${room.phase})`,
    `Seconds Left: ${secondsLeft}s`,
    `Players: ${playersCount} / ${MAX_PLAYERS}`,
    `DERASH Pool: ${derashPool} Virtual Credits`,
  ].join('\n');
}

function getMissingUrlHelpMessage(hostMode) {
  if (hostMode === 'preview-or-proxy') {
    return 'Server is currently running behind an authenticated preview or proxy without a public https:// WEBAPP_URL.\n\nSet WEBAPP_URL (e.g. your Shared App URL or https://your-app.onrender.com) in environment variables and configure it in @BotFather (/setmenubutton or /newapp).';
  }
  return 'No public https:// WEBAPP_URL is configured yet (running in local mode).\n\nDeploy to Render/Railway or set WEBAPP_URL (e.g. https://your-app.onrender.com) in environment variables and configure it in @BotFather (/setmenubutton or /newapp).';
}

const botAdminService = createBotAdminService({
  stateFilePath: path.resolve(__dirname, 'data', 'dil-bingo-bot-state.json'),
  getRoomSnapshot: () => {
    const envInfo = inspectRuntimeEnvironment();
    return {
      roomNumber: room.roomNumber,
      phase: room.phase,
      secondsLeft: getRoomSecondsLeft(),
      playersCount: getPlayersCount(),
      humanPlayersCount: getRealHumanEntries().length,
      maxPlayers: MAX_PLAYERS,
      derash: getServerDerashPool(),
      hostMode: envInfo.hostMode,
      platform: envInfo.platform,
      publicUrl: envInfo.publicUrl,
    };
  },
  getRoomStatusMessage: getTelegramRoomStatusMessage,
  getMissingUrlHelpMessage,
  pushPlayerCreditsWs: (playerId, grants) => {
    let sent = false;
    if (!wss) return false;
    for (const client of wss.clients) {
      if (client.playerId === playerId && client.readyState === WebSocket.OPEN) {
        sendPacket(client, 'VIRTUAL_CREDITS_GRANTED', { grants });
        sent = true;
      }
    }
    return sent;
  },
  pushPlayerRestrictionWs: (playerId, isRestricted) => {
    if (!wss) return;
    for (const client of wss.clients) {
      if (client.playerId === playerId && client.readyState === WebSocket.OPEN) {
        sendPacket(client, 'ACCOUNT_STATUS', { isRestricted });
      }
    }
  },
});

function startTelegramBotLauncher() {
  botAdminService.startTelegramBotPolling({
    resolveTelegramWebAppUrl,
  });
}

server.listen(PORT, HOST, () => {
  console.log(`DIL BINGO WebSocket & HTTP server listening on http://${HOST}:${PORT}`);
  logStartupDiagnostics();
  startTelegramBotLauncher();
});

let shuttingDown = false;
function shutdownGracefully(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`[DIL BINGO] Received ${signal}, shutting down cleanly...`);
  clearInterval(roomTickInterval);
  clearInterval(wsKeepaliveInterval);
  if (typeof botAdminService.stopTelegramBotPolling === 'function') {
    botAdminService.stopTelegramBotPolling();
  }
  if (wss) {
    for (const client of wss.clients) {
      try {
        client.close(1001, 'Server shutting down');
      } catch {
        // Ignore close error
      }
    }
    wss.close();
  }
  server.close(() => {
    process.exit(0);
  });
  setTimeout(() => process.exit(0), 5000).unref();
}

process.on('SIGTERM', () => shutdownGracefully('SIGTERM'));
process.on('SIGINT', () => shutdownGracefully('SIGINT'));
