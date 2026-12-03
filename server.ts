import 'dotenv/config';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { WebSocketServer, WebSocket } from 'ws';
import { createBotAdminService, isAdminTelegramConfigured } from './telegram-admin-bot.js';

type PatternId = 'ANY_LINE' | 'TWO_LINES' | 'FOUR_CORNERS' | 'X_PATTERN' | 'FULL_HOUSE';
type RoomPhase = 'INTERMISSION' | 'LIVE';
type CellValue = number | 'FREE';

interface PatternDef {
  label: string;
  patternId?: PatternId;
  patternName?: string;
  coords: Array<[number, number]>;
  indices: number[];
}

interface TakenEntry {
  cartellaId: number;
  stake: number;
  playerId: string;
  playerName: string;
  isBot: boolean;
}

interface WinnerRecord {
  roundNumber: number;
  winnerName: string;
  cartellaId: number;
  pot: number;
  lineLabel: string;
  patternName: string;
}

interface ExtendedWebSocket extends WebSocket {
  isAlive?: boolean;
  playerId?: string;
  lastReactionAt?: number;
}

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const INTERMISSION_SECONDS = 45;
const AUTO_DRAW_MS = 3500;
const TOTAL_CARTELLAS = 300;
const MAX_ROOM_PLAYERS = 300;
const DERASH_PAYOUT_RATE = 0.8;
const FREE_CELL_INDEX = 12;
const ALLOWED_STAKES = new Set([10, 25, 50]);
const BINGO_LETTERS = ['B', 'I', 'N', 'G', 'O'] as const;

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
   Deterministic Cartella Generator (1–300) & Pattern Verification
   -------------------------------------------------------------------------- */

const cartellaCache = new Map<number, CellValue[][]>();

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function getCartellaGrid(id: number): CellValue[][] {
  const cached = cartellaCache.get(id);
  if (cached) return cached;

  const rng = mulberry32(id * 2654435761 + 104729);
  const ranges: Array<[number, number]> = [
    [1, 15],
    [16, 30],
    [31, 45],
    [46, 60],
    [61, 75],
  ];

  const columns: CellValue[][] = ranges.map(([min, max], colIdx) => {
    const pool: number[] = [];
    for (let n = min; n <= max; n++) {
      pool.push(n);
    }
    for (let i = pool.length - 1; i > 0; i--) {
      const j = Math.floor(rng() * (i + 1));
      [pool[i], pool[j]] = [pool[j], pool[i]];
    }
    const picked: CellValue[] = pool.slice(0, 5);
    if (colIdx === 2) {
      picked[2] = 'FREE';
    }
    return picked;
  });

  const grid: CellValue[][] = Array.from({ length: 5 }, (_, r) =>
    Array.from({ length: 5 }, (__, c) => columns[c][r])
  );

  cartellaCache.set(id, grid);
  return grid;
}

function getAllLines(): PatternDef[] {
  const lines: PatternDef[] = [];
  for (let r = 0; r < 5; r++) {
    const coords = [0, 1, 2, 3, 4].map((c): [number, number] => [r, c]);
    lines.push({
      label: `Row ${r + 1}`,
      coords,
      indices: coords.map(([row, col]) => row * 5 + col),
    });
  }
  for (let c = 0; c < 5; c++) {
    const coords = [0, 1, 2, 3, 4].map((r): [number, number] => [r, c]);
    lines.push({
      label: `Col ${c + 1}`,
      coords,
      indices: coords.map(([row, col]) => row * 5 + col),
    });
  }
  const mainDiagCoords = [0, 1, 2, 3, 4].map((i): [number, number] => [i, i]);
  lines.push({
    label: 'Main Diagonal',
    coords: mainDiagCoords,
    indices: mainDiagCoords.map(([row, col]) => row * 5 + col),
  });
  const antiDiagCoords = [0, 1, 2, 3, 4].map((i): [number, number] => [i, 4 - i]);
  lines.push({
    label: 'Anti-Diagonal',
    coords: antiDiagCoords,
    indices: antiDiagCoords.map(([row, col]) => row * 5 + col),
  });
  return lines;
}

const WINNING_LINES = getAllLines();

const FOUR_CORNERS_DEF: PatternDef = {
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

const X_PATTERN_DEF: PatternDef = {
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

const FULL_HOUSE_DEF: PatternDef = {
  label: 'Full House',
  coords: Array.from({ length: 25 }, (_, i): [number, number] => [Math.floor(i / 5), i % 5]),
  indices: Array.from({ length: 25 }, (_, i) => i),
};

const TWO_LINES_FALLBACK_DEF: PatternDef = {
  label: 'Two Lines',
  patternId: 'TWO_LINES',
  patternName: 'Two Lines',
  coords: Array.from(
    new Map(
      [...WINNING_LINES[0].coords, ...WINNING_LINES[1].coords].map(([r, c]) => [
        `${r}-${c}`,
        [r, c] as [number, number],
      ])
    ).values()
  ),
  indices: Array.from(new Set([...WINNING_LINES[0].indices, ...WINNING_LINES[1].indices])),
};

const SINGLE_LINE_FALLBACK_DEF: PatternDef = {
  ...WINNING_LINES[0],
  patternId: 'ANY_LINE',
  patternName: 'Single Line',
  label: `Single Line · ${WINNING_LINES[0].label}`,
};

type MarkedCellsInput = Set<number | 'FREE'> | boolean[] | Array<number | 'FREE'> | null | undefined;

interface PatternEvaluationResult {
  matched: boolean;
  patternId: PatternId | null;
  patternName: string | null;
  label: string | null;
  coords: Array<[number, number]>;
  indices: number[];
  completedLinesCount: number;
}

interface BingoClaimValidationResult {
  valid: boolean;
  isValid: boolean;
  patternId: PatternId | null;
  patternName: string | null;
  winningLine: PatternDef | null;
  unmarkedCalledLine: PatternDef | null;
  completedLinesCount: number;
}

function buildIsCellMarked(markedCells: MarkedCellsInput): (index: number) => boolean {
  const isBooleanMask =
    Array.isArray(markedCells) &&
    markedCells.length === 25 &&
    markedCells.every((v): v is boolean => typeof v === 'boolean');

  const indexSet =
    markedCells instanceof Set
      ? markedCells
      : Array.isArray(markedCells) && !isBooleanMask
        ? new Set<number | 'FREE'>(markedCells as Array<number | 'FREE'>)
        : null;

  return (index: number) => {
    if (index === FREE_CELL_INDEX) return true;
    if (isBooleanMask && Array.isArray(markedCells)) return Boolean(markedCells[index]);
    if (indexSet) return indexSet.has(index);
    return false;
  };
}

function evaluateMarkedPatterns(markedCells: MarkedCellsInput, isBot = false): PatternEvaluationResult {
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
    const coordMap = new Map<string, [number, number]>();
    const indexSet = new Set<number>();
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
    const coordMap = new Map<string, [number, number]>();
    const indexSet = new Set<number>();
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

function checkBingoPattern(markedCells: MarkedCellsInput, isBot = false): boolean {
  return evaluateMarkedPatterns(markedCells, Boolean(isBot)).matched;
}

function getCalledCellIndices(grid: CellValue[][], calledSet: Set<number>): Set<number> {
  const indices = new Set<number>();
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

function resolveVerifiedMarkedIndices(
  grid: CellValue[][],
  calledSet: Set<number>,
  markedCells: MarkedCellsInput
): { verifiedIndices: Set<number>; calledIndices: Set<number> } {
  const calledIndices = getCalledCellIndices(grid, calledSet);
  if (markedCells === null || markedCells === undefined) {
    return { verifiedIndices: calledIndices, calledIndices };
  }

  const verifiedIndices = new Set<number>([FREE_CELL_INDEX]);

  if (
    Array.isArray(markedCells) &&
    markedCells.length === 25 &&
    markedCells.every((v): v is boolean => typeof v === 'boolean')
  ) {
    for (let idx = 0; idx < 25; idx++) {
      if (markedCells[idx] && calledIndices.has(idx)) {
        verifiedIndices.add(idx);
      }
    }
    return { verifiedIndices, calledIndices };
  }

  const rawItems: Array<number | string> =
    markedCells instanceof Set
      ? Array.from(markedCells)
      : Array.isArray(markedCells)
        ? (markedCells as Array<number | 'FREE'>)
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
      rawItems.filter((v): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0 && v < 25)
    );
    for (const idx of idxSet) {
      if (calledIndices.has(idx)) {
        verifiedIndices.add(idx);
      }
    }
  }

  return { verifiedIndices, calledIndices };
}

function validateBingoClaim(params: {
  cartellaId: number;
  markedCells?: MarkedCellsInput;
  calledNumbers: number[] | Set<number>;
  isBot?: boolean;
}): BingoClaimValidationResult {
  const { cartellaId, markedCells = null, calledNumbers, isBot = false } = params;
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

  if (isPatternComplete && evaluation.matched && evaluation.patternId && evaluation.patternName && evaluation.label) {
    const winningLine: PatternDef = {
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
  const unmarkedCalledLine: PatternDef | null =
    calledEvaluation.matched && calledEvaluation.patternId && calledEvaluation.patternName && calledEvaluation.label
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
   Authoritative Multiplayer Room State
   -------------------------------------------------------------------------- */

interface ServerRoomState {
  roomNumber: number;
  phase: RoomPhase;
  intermissionEndsAt: number;
  nextDrawAt: number;
  lastCrowdTickAt: number;
  lastSecondBroadcast: number;
  drawDeck: number[];
  calledNumbers: number[];
  calledSet: Set<number>;
  takenEntries: Map<number, TakenEntry>;
  playerCartellas: Map<string, number>;
  roundConcluded: boolean;
  lastWinner: WinnerRecord | null;
}

const room: ServerRoomState = {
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

function sanitizePlayerName(raw: unknown): string {
  const cleaned = typeof raw === 'string' ? raw.trim().replace(/\s+/g, ' ') : '';
  return cleaned ? cleaned.slice(0, 24) : 'Player';
}

function sanitizePlayerId(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 80) return null;
  return trimmed;
}

function getPlayersCount(): number {
  return Math.min(MAX_ROOM_PLAYERS, room.takenEntries.size);
}

function getRealHumanEntries(): TakenEntry[] {
  const humans: TakenEntry[] = [];
  for (const entry of room.takenEntries.values()) {
    if (!entry.isBot) humans.push(entry);
  }
  return humans;
}

function getServerDerashPool(): number {
  let totalPool = 0;
  for (const entry of room.takenEntries.values()) {
    totalPool += entry.stake;
  }
  return Math.round(totalPool * DERASH_PAYOUT_RATE);
}

function pickAvailableCartellaId(): number | null {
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

function seedInitialCrowd(): void {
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
    maxPlayers: MAX_ROOM_PLAYERS,
    derashPool: getServerDerashPool(),
    // Privacy rule: expose only taken cartella numbers, never owner identities or rosters
    takenCartellas: Array.from(room.takenEntries.keys()),
    calledNumbers: [...room.calledNumbers],
    roundConcluded: room.roundConcluded,
    lastWinner: room.lastWinner,
  };
}

let wss: WebSocketServer;

function sendPacket(ws: WebSocket, type: string, payload: unknown): void {
  if (ws.readyState !== WebSocket.OPEN) return;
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

function broadcastPacket(type: string, payload: unknown, excludeWs?: WebSocket): void {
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

function startNewIntermission(incrementRound: boolean): void {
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

function startLiveRound(): void {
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

function concludeRoundOnServer(params: {
  winnerPeerId: string;
  winnerName: string;
  cartellaId: number;
  winningLine: PatternDef;
  derashPrize: number;
}): void {
  if (room.roundConcluded) return;
  room.roundConcluded = true;

  const nextEndsAt = Date.now() + INTERMISSION_SECONDS * 1000;
  const patternName = params.winningLine.patternName || params.winningLine.label;
  room.lastWinner = {
    roundNumber: room.roomNumber,
    winnerName: params.winnerName,
    cartellaId: params.cartellaId,
    pot: params.derashPrize,
    lineLabel: params.winningLine.label,
    patternName,
  };

  broadcastPacket('ROUND_WINNER', {
    roomNumber: room.roomNumber,
    patternName,
    winnerPeerId: params.winnerPeerId,
    winnerName: params.winnerName,
    cartellaId: params.cartellaId,
    winningLine: params.winningLine,
    derashPrize: params.derashPrize,
    nextIntermissionEndsAt: nextEndsAt,
  });

  botAdminService.recordRoundWinner({
    winnerPeerId: params.winnerPeerId,
    winnerName: params.winnerName,
    cartellaId: params.cartellaId,
    pot: params.derashPrize,
    patternName,
    isBot: params.winnerPeerId === 'bot',
  });

  startNewIntermission(true);
}

function resolveGuaranteedServerWinner(): void {
  if (room.roundConcluded) return;
  const humanEntries = getRealHumanEntries();

  // Real-Player Priority: if >= 1 real player joined, a real player MUST win
  if (humanEntries.length > 0) {
    let bestHuman = humanEntries[0];
    let bestLinesCount = -1;
    let bestProgress = -1;
    let bestLine: PatternDef | null = null;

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

  // Spectator-only round with 0 humans: bot may ONLY win with Two Lines (TWO_LINES)
  let bestBot: TakenEntry | null = null;
  let bestBotLines = -1;
  let bestBotProgress = -1;
  let bestBotLine: PatternDef | null = null;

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

  const chosenId = bestBot ? bestBot.cartellaId : 1;
  const chosenName = bestBot ? bestBot.playerName : BOT_WINNER_NAMES[0];
  concludeRoundOnServer({
    winnerPeerId: 'bot',
    winnerName: chosenName,
    cartellaId: chosenId,
    winningLine: bestBotLine || TWO_LINES_FALLBACK_DEF,
    derashPrize: getServerDerashPool(),
  });
}

function drawNextServerBall(): void {
  if (room.phase !== 'LIVE' || room.roundConcluded) return;

  if (room.drawDeck.length === 0) {
    resolveGuaranteedServerWinner();
    return;
  }

  const nextNum = room.drawDeck.shift()!;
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

  // Real-Player Priority: only check bots when 0 real humans are in the round,
  // and require TWO LINES (TWO_LINES) for bots to qualify for BINGO.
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

function handleClientMessage(ws: ExtendedWebSocket, rawData: string): void {
  let msg: { type?: unknown; payload?: Record<string, unknown>; senderId?: unknown };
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
      const grantIds = Array.isArray(payload.grantIds)
        ? payload.grantIds.filter((id): id is string => typeof id === 'string')
        : [];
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

      // Allow real player to claim a slot cleanly (never exceeding 300 capacity)
      if (!currentHolder && room.takenEntries.size >= MAX_ROOM_PLAYERS) {
        // Free one anonymous crowd slot so real player priority holds up to 300 real players
        for (const [key, entry] of room.takenEntries.entries()) {
          if (entry.isBot) {
            room.takenEntries.delete(key);
            break;
          }
        }
      }

      if (!room.takenEntries.has(cartellaId) && room.takenEntries.size >= MAX_ROOM_PLAYERS) {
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

      const rawMarkedSource = Array.isArray(payload.markedIndices)
        ? payload.markedIndices
        : Array.isArray(payload.markedCells)
          ? payload.markedCells
          : null;
      const filteredMarked = rawMarkedSource
        ? rawMarkedSource.filter(
            (v): v is number | 'FREE' => typeof v === 'number' || v === 'FREE'
          )
        : null;

      const validation = validateBingoClaim({
        cartellaId,
        markedCells: filteredMarked,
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
   Server Bootstrap (Express + Vite/Static + WebSocket on Port 3000)
   -------------------------------------------------------------------------- */

async function startServer(): Promise<void> {
  const app = express();
  app.set('trust proxy', 1);
  app.disable('x-powered-by');

  app.use((req, _res, next) => {
    captureWebAppUrlFromHeaders(req.headers);
    next();
  });

  app.get(['/health', '/api/health', '/api/server-status'], (_req, res) => {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.json(getServerStatusPayload());
  });

  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(
      express.static(distDir, {
        setHeaders: (res, servedPath) => {
          res.setHeader('X-Content-Type-Options', 'nosniff');
          if (servedPath.endsWith('.html') || servedPath.endsWith('service-worker.js')) {
            res.setHeader('Cache-Control', 'no-cache');
          } else {
            res.setHeader('Cache-Control', 'public, max-age=3600');
          }
        },
      })
    );
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.setHeader('X-Content-Type-Options', 'nosniff');
        res.setHeader('Cache-Control', 'no-cache');
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build artifacts not found.');
      }
    });
  }

  const server = http.createServer(app);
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

  wss.on('connection', (ws: ExtendedWebSocket) => {
    ws.isAlive = true;
    ws.on('pong', () => {
      ws.isAlive = true;
    });

    sendPacket(ws, 'ROOM_SYNC', serializeRoomSyncPayload());

    ws.on('message', (data) => {
      handleClientMessage(ws, data.toString());
    });
  });

  // Seed initial intermission occupancy
  seedInitialCrowd();

  // Authoritative 500ms room heartbeat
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

  // Keepalive WebSocket ping
  const wsKeepaliveInterval = setInterval(() => {
    for (const client of wss.clients) {
      const extClient = client as ExtendedWebSocket;
      if (extClient.isAlive === false) {
        extClient.terminate();
        continue;
      }
      extClient.isAlive = false;
      extClient.ping();
    }
  }, 30000);

  /* --------------------------------------------------------------------------
     Telegram Bot Launcher (Activated via TELEGRAM_BOT_TOKEN)
     -------------------------------------------------------------------------- */

  function startTelegramBotLauncher(): void {
    botAdminService.startTelegramBotPolling({
      resolveTelegramWebAppUrl,
    });
  }

  server.listen(PORT, HOST, () => {
    console.log(`DIL BINGO server listening on http://${HOST}:${PORT}`);
    logStartupDiagnostics();
    startTelegramBotLauncher();
  });

  let shuttingDown = false;
  const shutdownGracefully = (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`[DIL BINGO] Received ${signal}, shutting down cleanly...`);
    clearInterval(roomTickInterval);
    clearInterval(wsKeepaliveInterval);
    botAdminService.stopTelegramBotPolling?.();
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
  };

  process.on('SIGTERM', () => shutdownGracefully('SIGTERM'));
  process.on('SIGINT', () => shutdownGracefully('SIGINT'));
}

type HostMode = 'public-https' | 'preview-or-proxy' | 'local';
type RuntimePlatform = 'render' | 'railway' | 'koyeb' | 'cloud-run' | 'local';

interface RuntimeEnvironmentInfo {
  port: number;
  host: string;
  platform: RuntimePlatform;
  hostMode: HostMode;
  hasPublicHttpsUrl: boolean;
  publicUrl: string | null;
  telegramBotConfigured: boolean;
}

let discoveredForwardedWebAppUrl: string | null = null;
const lastSeenForwardedInfo: {
  proto: string | null;
  host: string | null;
  isPreviewProxy: boolean;
} = {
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

function isAuthenticatedPreviewHost(hostname: string): boolean {
  if (typeof hostname !== 'string') return false;
  return /^ais-dev-.*\.run\.app$/i.test(hostname.trim());
}

function isSafePublicTelegramHost(hostname: string): boolean {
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

function parseRawHttpUrl(rawUrl: string | undefined, defaultScheme = 'https'): URL | null {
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

function normalizePublicWebAppUrl(rawUrl: string | undefined, defaultScheme = 'https'): string | null {
  const parsed = parseRawHttpUrl(rawUrl, defaultScheme);
  if (!parsed || parsed.protocol !== 'https:') {
    return null;
  }
  if (!isSafePublicTelegramHost(parsed.hostname)) {
    return null;
  }
  return parsed.origin;
}

function captureWebAppUrlFromHeaders(headers: http.IncomingHttpHeaders): void {
  if (!headers) return;
  const rawProto =
    typeof headers['x-forwarded-proto'] === 'string'
      ? headers['x-forwarded-proto'].split(',')[0].trim().toLowerCase()
      : '';
  const rawHostHeader = headers['x-forwarded-host'] || headers.host;
  const rawHost =
    typeof rawHostHeader === 'string' ? rawHostHeader.split(',')[0].trim() : '';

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

function resolveTelegramWebAppUrl(): string | null {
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

function inspectRuntimeEnvironment(): RuntimeEnvironmentInfo {
  const platform: RuntimePlatform =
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

  const hostMode: HostMode = publicUrl
    ? 'public-https'
    : isAuthenticatedPreview || Boolean(lastSeenForwardedInfo.proto && lastSeenForwardedInfo.proto !== 'https')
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

function getRoomSecondsLeft(): number {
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
    maxPlayers: MAX_ROOM_PLAYERS,
    derash,
    derashPool: derash,
  };
}

function logStartupDiagnostics(): void {
  const diag = inspectRuntimeEnvironment();
  console.log(
    [
      '[DIL BINGO] Runtime Diagnostics:',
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
        ? '[DIL BINGO] Hint: Authenticated preview/proxy detected without a public https:// WEBAPP_URL. Publish to Cloud Run or set WEBAPP_URL to a public https:// domain for Telegram Mini App launch.'
        : diag.platform === 'cloud-run'
          ? '[DIL BINGO] Hint: Cloud Run container ready; public https:// URL will auto-detect from incoming HTTPS traffic or WEBAPP_URL.'
          : '[DIL BINGO] Hint: Local mode active. Publish to Cloud Run or set a public https:// WEBAPP_URL to enable Telegram Mini App launching.'
    );
  }
}

function getMissingUrlHelpMessage(hostMode: string): string {
  if (hostMode === 'preview-or-proxy') {
    return 'Server is currently running behind an authenticated preview or proxy without a public https:// WEBAPP_URL.\n\nSet WEBAPP_URL (e.g. your Shared App URL or https://your-app.onrender.com) in environment variables and configure it in @BotFather (/setmenubutton or /newapp).';
  }
  return 'No public https:// WEBAPP_URL is configured yet (running in local mode).\n\nDeploy to Render/Railway or set WEBAPP_URL (e.g. https://your-app.onrender.com) in environment variables and configure it in @BotFather (/setmenubutton or /newapp).';
}

const botAdminService = createBotAdminService({
  stateFilePath: path.resolve(process.cwd(), 'data', 'dil-bingo-bot-state.json'),
  getRoomSnapshot: () => {
    const envInfo = inspectRuntimeEnvironment();
    const secondsLeft = getRoomSecondsLeft();
    return {
      roomNumber: room.roomNumber,
      phase: room.phase,
      secondsLeft,
      playersCount: getPlayersCount(),
      humanPlayersCount: getRealHumanEntries().length,
      maxPlayers: MAX_ROOM_PLAYERS,
      derash: getServerDerashPool(),
      hostMode: envInfo.hostMode,
      platform: envInfo.platform,
      publicUrl: envInfo.publicUrl,
    };
  },
  getRoomStatusMessage: () => {
    const secondsLeft = getRoomSecondsLeft();
    const phaseLabel = room.phase === 'INTERMISSION' ? '45s Intermission' : 'Live Game';
    const playersCount = getPlayersCount();
    const derashPool = getServerDerashPool().toLocaleString('en-US');

    return [
      `DIL BINGO · Room #${room.roomNumber}`,
      `Phase: ${phaseLabel} (${room.phase})`,
      `Seconds Left: ${secondsLeft}s`,
      `Players: ${playersCount} / ${MAX_ROOM_PLAYERS}`,
      `DERASH Pool: ${derashPool} Virtual Credits`,
    ].join('\n');
  },
  getMissingUrlHelpMessage,
  pushPlayerCreditsWs: (playerId, grants) => {
    let sent = false;
    if (!wss) return false;
    for (const client of wss.clients) {
      const extClient = client as ExtendedWebSocket;
      if (extClient.playerId === playerId && extClient.readyState === WebSocket.OPEN) {
        sendPacket(extClient, 'VIRTUAL_CREDITS_GRANTED', { grants });
        sent = true;
      }
    }
    return sent;
  },
  pushPlayerRestrictionWs: (playerId, isRestricted) => {
    if (!wss) return;
    for (const client of wss.clients) {
      const extClient = client as ExtendedWebSocket;
      if (extClient.playerId === playerId && extClient.readyState === WebSocket.OPEN) {
        sendPacket(extClient, 'ACCOUNT_STATUS', { isRestricted });
      }
    }
  },
});

startServer().catch((err) => {
  console.error('Failed to start DIL BINGO server:', err);
  process.exit(1);
});
