import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const MIN_REQUEST_CREDITS = 10;
const MAX_REQUEST_CREDITS = 5000;
const MAX_PENDING_PER_PLAYER = 3;
const PAGE_SIZE = 5;
const INITIAL_DEMO_CREDITS = 100;

function normalizeNumericTelegramId(raw) {
  if (typeof raw === 'number' && Number.isSafeInteger(raw) && raw > 0) {
    return String(raw);
  }
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!/^\d{4,20}$/.test(trimmed)) return null;
  return trimmed;
}

export function getConfiguredAdminTelegramId() {
  return normalizeNumericTelegramId(process.env.ADMIN_TELEGRAM_ID);
}

export function isAdminTelegramConfigured() {
  return Boolean(getConfiguredAdminTelegramId());
}

export function isAuthorizedSuperAdmin(telegramUserId, fromObj = null) {
  if (fromObj && fromObj.is_bot === true) return false;
  const configuredAdminId = getConfiguredAdminTelegramId();
  if (!configuredAdminId) return false;
  const candidateId = normalizeNumericTelegramId(telegramUserId);
  if (!candidateId) return false;
  return candidateId === configuredAdminId;
}

function formatUtcTimestamp(isoOrMs) {
  const date = isoOrMs ? new Date(isoOrMs) : new Date();
  if (Number.isNaN(date.getTime())) return 'N/A';
  return date.toISOString().replace('T', ' ').slice(0, 19) + ' UTC';
}

function sanitizeTextField(raw, fallback = '', maxLen = 40) {
  if (typeof raw !== 'string') return fallback;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim();
  if (!cleaned) return fallback;
  return cleaned.slice(0, maxLen);
}

function formatUsernameDisplay(username, displayName) {
  const cleanUser = sanitizeTextField(username, '', 32).replace(/^@+/, '');
  if (cleanUser) return `@${cleanUser}`;
  const cleanName = sanitizeTextField(displayName, '', 32);
  return cleanName || 'No username';
}

function createDefaultStoreState() {
  return {
    nextRequestSeq: 1001,
    nextPlayerRefSeq: 1,
    requests: [],
    players: {},
    gameStats: {
      totalRoundsCompleted: 0,
      totalBallsDrawn: 0,
      totalCartellasLocked: 0,
      totalStakesVirtualCredits: 0,
      totalDerashAwarded: 0,
      humanWins: 0,
      botWins: 0,
      recentWinners: [],
    },
  };
}

export function createBotAdminService(options = {}) {
  const {
    stateFilePath = path.resolve(process.cwd(), 'data', 'dil-bingo-bot-state.json'),
    getRoomSnapshot = () => ({
      roomNumber: 104,
      phase: 'INTERMISSION',
      secondsLeft: 45,
      playersCount: 0,
      humanPlayersCount: 0,
      maxPlayers: 300,
      derash: 0,
      hostMode: 'local',
      platform: 'local',
      publicUrl: null,
    }),
    getRoomStatusMessage = () => 'DIL BINGO Room Status unavailable.',
    getMissingUrlHelpMessage = () => 'No public https:// WEBAPP_URL configured.',
    pushPlayerCreditsWs = () => false,
    pushPlayerRestrictionWs = () => {},
  } = options;

  let resolvedStatePath = path.resolve(stateFilePath);
  const fallbackStatePath = path.join(os.tmpdir(), 'dil-bingo-bot-state.json');

  function loadStore() {
    const defaults = createDefaultStoreState();
    try {
      const targetPath = fs.existsSync(resolvedStatePath)
        ? resolvedStatePath
        : fs.existsSync(fallbackStatePath)
          ? fallbackStatePath
          : null;
      if (!targetPath) {
        return defaults;
      }
      const raw = fs.readFileSync(targetPath, 'utf8');
      const parsed = JSON.parse(raw);
      if (!parsed || typeof parsed !== 'object') return defaults;
      return {
        nextRequestSeq:
          typeof parsed.nextRequestSeq === 'number' && parsed.nextRequestSeq >= 1001
            ? parsed.nextRequestSeq
            : defaults.nextRequestSeq,
        nextPlayerRefSeq:
          typeof parsed.nextPlayerRefSeq === 'number' && parsed.nextPlayerRefSeq >= 1
            ? parsed.nextPlayerRefSeq
            : defaults.nextPlayerRefSeq,
        requests: Array.isArray(parsed.requests) ? parsed.requests : [],
        players:
          parsed.players && typeof parsed.players === 'object' && !Array.isArray(parsed.players)
            ? parsed.players
            : {},
        gameStats: {
          ...defaults.gameStats,
          ...(parsed.gameStats && typeof parsed.gameStats === 'object' ? parsed.gameStats : {}),
          recentWinners: Array.isArray(parsed.gameStats?.recentWinners)
            ? parsed.gameStats.recentWinners.slice(0, 10)
            : [],
        },
      };
    } catch {
      return defaults;
    }
  }

  let store = loadStore();

  function writeStateAtomically(targetPath) {
    fs.mkdirSync(path.dirname(targetPath), { recursive: true });
    const tmpPath = `${targetPath}.tmp`;
    fs.writeFileSync(tmpPath, JSON.stringify(store, null, 2), 'utf8');
    fs.renameSync(tmpPath, targetPath);
  }

  function saveStore() {
    try {
      writeStateAtomically(resolvedStatePath);
    } catch (primaryErr) {
      if (resolvedStatePath !== fallbackStatePath) {
        try {
          writeStateAtomically(fallbackStatePath);
          resolvedStatePath = fallbackStatePath;
          return;
        } catch {
          // Fall through to warning
        }
      }
      console.warn(
        'Failed to persist DIL BINGO bot state:',
        primaryErr instanceof Error ? primaryErr.message : String(primaryErr)
      );
    }
  }

  function findPlayerByRef(refId) {
    if (typeof refId !== 'string' || !refId) return null;
    for (const player of Object.values(store.players)) {
      if (player && player.refId === refId) {
        return player;
      }
    }
    return null;
  }

  function ensurePlayerRecord({
    playerId,
    telegramUserId = null,
    chatId = null,
    username = '',
    displayName = 'Player',
  }) {
    if (typeof playerId !== 'string' || !playerId.trim() || playerId.startsWith('crowd-')) {
      return null;
    }
    const cleanId = playerId.trim().slice(0, 80);
    const nowIso = new Date().toISOString();
    let rec = store.players[cleanId];
    if (!rec) {
      const refId = `P${store.nextPlayerRefSeq++}`;
      rec = {
        refId,
        playerId: cleanId,
        telegramUserId: normalizeNumericTelegramId(telegramUserId),
        chatId: chatId ?? null,
        username: sanitizeTextField(username, '', 32).replace(/^@+/, ''),
        displayName: sanitizeTextField(displayName, 'Player', 32),
        virtualCredits: INITIAL_DEMO_CREDITS,
        totalGrantedCredits: 0,
        roundsPlayed: 0,
        winsCount: 0,
        totalWonCredits: 0,
        isRestricted: false,
        pendingGrants: [],
        createdAt: nowIso,
        lastSeenAt: nowIso,
      };
      store.players[cleanId] = rec;
    } else {
      if (telegramUserId) {
        rec.telegramUserId = normalizeNumericTelegramId(telegramUserId) || rec.telegramUserId;
      }
      if (chatId !== null && chatId !== undefined) {
        rec.chatId = chatId;
      }
      const cleanUser = sanitizeTextField(username, '', 32).replace(/^@+/, '');
      if (cleanUser) rec.username = cleanUser;
      const cleanName = sanitizeTextField(displayName, '', 32);
      if (cleanName && cleanName !== 'Player') rec.displayName = cleanName;
      if (!rec.refId) rec.refId = `P${store.nextPlayerRefSeq++}`;
      if (!Array.isArray(rec.pendingGrants)) rec.pendingGrants = [];
      rec.lastSeenAt = nowIso;
    }
    saveStore();
    return rec;
  }

  function upsertPlayerFromTelegram(from, chatId) {
    const tgId = normalizeNumericTelegramId(from?.id);
    if (!tgId) return null;
    const firstName = sanitizeTextField(from?.first_name, '', 20);
    const lastName = sanitizeTextField(from?.last_name, '', 20);
    const username = sanitizeTextField(from?.username, '', 32).replace(/^@+/, '');
    const displayName =
      [firstName, lastName].filter(Boolean).join(' ') ||
      (username ? `@${username}` : `Player ${tgId.slice(-4)}`);

    return ensurePlayerRecord({
      playerId: `tg_${tgId}`,
      telegramUserId: tgId,
      chatId: chatId ?? Number(tgId),
      username,
      displayName,
    });
  }

  function upsertPlayerFromWebSocket({ playerId, playerName, username = '' }) {
    if (typeof playerId !== 'string' || !playerId.trim()) return null;
    const cleanId = playerId.trim();
    if (cleanId.startsWith('crowd-') || cleanId === 'bot') return null;
    const tgMatch = /^tg_(\d{4,20})$/.exec(cleanId);
    return ensurePlayerRecord({
      playerId: cleanId,
      telegramUserId: tgMatch ? tgMatch[1] : null,
      username,
      displayName: sanitizeTextField(playerName, 'Player', 32),
    });
  }

  function isPlayerRestricted(playerId) {
    if (typeof playerId !== 'string') return false;
    return Boolean(store.players[playerId]?.isRestricted);
  }

  function getPendingGrantsForPlayer(playerId) {
    const rec = store.players[playerId];
    if (!rec || !Array.isArray(rec.pendingGrants)) return [];
    return [...rec.pendingGrants];
  }

  function acknowledgeGrantsForPlayer(playerId, grantIds) {
    const rec = store.players[playerId];
    if (!rec || !Array.isArray(rec.pendingGrants) || !Array.isArray(grantIds)) return;
    const ackSet = new Set(grantIds.map(String));
    const before = rec.pendingGrants.length;
    rec.pendingGrants = rec.pendingGrants.filter((g) => !ackSet.has(String(g.grantId)));
    if (rec.pendingGrants.length !== before) {
      saveStore();
    }
  }

  function recordCartellaLocked({ playerId, stake, isBot }) {
    store.gameStats.totalCartellasLocked += 1;
    store.gameStats.totalStakesVirtualCredits += Number(stake) || 0;
    if (!isBot && playerId && store.players[playerId]) {
      store.players[playerId].roundsPlayed += 1;
      store.players[playerId].lastSeenAt = new Date().toISOString();
    }
    saveStore();
  }

  function recordBallDrawn() {
    store.gameStats.totalBallsDrawn += 1;
  }

  function recordRoundWinner({ winnerPeerId, winnerName, cartellaId, pot, patternName, isBot }) {
    store.gameStats.totalRoundsCompleted += 1;
    store.gameStats.totalDerashAwarded += Number(pot) || 0;
    if (isBot) {
      store.gameStats.botWins += 1;
    } else {
      store.gameStats.humanWins += 1;
      if (winnerPeerId && store.players[winnerPeerId]) {
        store.players[winnerPeerId].winsCount += 1;
        store.players[winnerPeerId].totalWonCredits += Number(pot) || 0;
        store.players[winnerPeerId].lastSeenAt = new Date().toISOString();
      }
    }
    store.gameStats.recentWinners.unshift({
      winnerName: sanitizeTextField(winnerName, 'Player', 24),
      cartellaId: Number(cartellaId) || 1,
      pot: Number(pot) || 0,
      patternName: sanitizeTextField(patternName, 'Line', 32),
      isBot: Boolean(isBot),
      endedAt: new Date().toISOString(),
    });
    store.gameStats.recentWinners = store.gameStats.recentWinners.slice(0, 10);
    saveStore();
  }

  function createVirtualCreditRequest({ from, chatId, requestedCredits }) {
    const player = upsertPlayerFromTelegram(from, chatId);
    if (!player) {
      return { ok: false, error: 'Could not verify your Telegram player ID.' };
    }
    if (player.isRestricted) {
      return {
        ok: false,
        error: 'Your account is currently restricted by the administrator and cannot request virtual credits.',
      };
    }

    const amount = Number(requestedCredits);
    if (!Number.isInteger(amount) || amount < MIN_REQUEST_CREDITS || amount > MAX_REQUEST_CREDITS) {
      return {
        ok: false,
        error: `Enter a whole number between ${MIN_REQUEST_CREDITS} and ${MAX_REQUEST_CREDITS} virtual credits.`,
      };
    }

    const pendingCount = store.requests.filter(
      (r) => r.playerId === player.playerId && r.status === 'PENDING'
    ).length;
    if (pendingCount >= MAX_PENDING_PER_PLAYER) {
      return {
        ok: false,
        error: `You already have ${pendingCount} pending virtual credit requests. Please wait for Super Admin review.`,
      };
    }

    const requestRecord = {
      id: `VCR-${store.nextRequestSeq++}`,
      playerId: player.playerId,
      telegramUserId: player.telegramUserId,
      chatId: chatId ?? player.chatId,
      username: player.username,
      displayName: player.displayName,
      requestedCredits: amount,
      createdAt: new Date().toISOString(),
      status: 'PENDING',
      reviewedByAdminId: null,
      reviewedAt: null,
      decision: null,
    };

    store.requests.unshift(requestRecord);
    saveStore();
    return { ok: true, request: requestRecord, player };
  }

  function decideVirtualCreditRequest({ requestId, decision, adminUserId }) {
    if (!isAuthorizedSuperAdmin(adminUserId)) {
      return { ok: false, code: 'ACCESS_DENIED', error: 'Access Denied.' };
    }
    const adminId = getConfiguredAdminTelegramId();
    const req = store.requests.find((r) => r.id === requestId);
    if (!req) {
      return { ok: false, code: 'NOT_FOUND', error: `Request ${requestId} was not found.` };
    }
    if (req.status !== 'PENDING') {
      return {
        ok: false,
        code: 'DUPLICATE_DECISION',
        request: req,
        error: `Duplicate action blocked: ${req.id} was already ${req.status} by Admin ${req.reviewedByAdminId || 'unknown'} at ${formatUtcTimestamp(req.reviewedAt)}.`,
      };
    }

    const normalizedDecision = decision === 'APPROVED' ? 'APPROVED' : 'REJECTED';
    const decidedAt = new Date().toISOString();

    req.status = normalizedDecision;
    req.decision = normalizedDecision;
    req.reviewedByAdminId = adminId;
    req.reviewedAt = decidedAt;

    let player = store.players[req.playerId];
    if (!player) {
      player = ensurePlayerRecord({
        playerId: req.playerId,
        telegramUserId: req.telegramUserId,
        chatId: req.chatId,
        username: req.username,
        displayName: req.displayName,
      });
    }

    let grantPayload = null;
    if (normalizedDecision === 'APPROVED' && player) {
      player.virtualCredits = (Number(player.virtualCredits) || 0) + req.requestedCredits;
      player.totalGrantedCredits = (Number(player.totalGrantedCredits) || 0) + req.requestedCredits;
      grantPayload = {
        grantId: req.id,
        amount: req.requestedCredits,
        label: `Virtual Credits Approved (${req.id})`,
        decidedAt,
        adminId,
        totalVirtualCredits: player.virtualCredits,
      };
      if (!Array.isArray(player.pendingGrants)) player.pendingGrants = [];
      player.pendingGrants.push(grantPayload);
      const delivered = pushPlayerCreditsWs(player.playerId, [grantPayload]);
      if (delivered) {
        // Keep grant queued until client acknowledges via CREDITS_ACK so offline/race deliveries stay safe
      }
    }

    saveStore();
    return { ok: true, request: req, player, grantPayload };
  }

  function adminGrantBonusCredits({ playerRef, amount, adminUserId }) {
    if (!isAuthorizedSuperAdmin(adminUserId)) {
      return { ok: false, code: 'ACCESS_DENIED', error: 'Access Denied.' };
    }
    const adminId = getConfiguredAdminTelegramId();
    const player = findPlayerByRef(playerRef);
    if (!player) {
      return { ok: false, code: 'NOT_FOUND', error: 'Player record not found.' };
    }
    const credits = Number(amount);
    if (!Number.isInteger(credits) || credits < 1 || credits > MAX_REQUEST_CREDITS) {
      return { ok: false, code: 'INVALID_AMOUNT', error: 'Invalid virtual credit amount.' };
    }

    const nowIso = new Date().toISOString();
    const auditId = `VCR-${store.nextRequestSeq++}`;
    const auditRecord = {
      id: auditId,
      playerId: player.playerId,
      telegramUserId: player.telegramUserId,
      chatId: player.chatId,
      username: player.username,
      displayName: player.displayName,
      requestedCredits: credits,
      createdAt: nowIso,
      status: 'APPROVED',
      reviewedByAdminId: adminId,
      reviewedAt: nowIso,
      decision: 'APPROVED',
      source: 'ADMIN_DIRECT_GRANT',
    };
    store.requests.unshift(auditRecord);

    player.virtualCredits = (Number(player.virtualCredits) || 0) + credits;
    player.totalGrantedCredits = (Number(player.totalGrantedCredits) || 0) + credits;
    const grantPayload = {
      grantId: auditId,
      amount: credits,
      label: `Admin Virtual Credit Grant (${auditId})`,
      decidedAt: nowIso,
      adminId,
      totalVirtualCredits: player.virtualCredits,
    };
    if (!Array.isArray(player.pendingGrants)) player.pendingGrants = [];
    player.pendingGrants.push(grantPayload);
    pushPlayerCreditsWs(player.playerId, [grantPayload]);

    saveStore();
    return { ok: true, player, auditRecord, grantPayload };
  }

  function adminTogglePlayerRestriction({ playerRef, adminUserId }) {
    if (!isAuthorizedSuperAdmin(adminUserId)) {
      return { ok: false, code: 'ACCESS_DENIED', error: 'Access Denied.' };
    }
    const player = findPlayerByRef(playerRef);
    if (!player) {
      return { ok: false, code: 'NOT_FOUND', error: 'Player record not found.' };
    }
    player.isRestricted = !Boolean(player.isRestricted);
    player.lastSeenAt = new Date().toISOString();
    saveStore();
    pushPlayerRestrictionWs(player.playerId, player.isRestricted);
    return { ok: true, player };
  }

  /* ------------------------------------------------------------------------
     Telegram Message & Inline Keyboard Builders
     ------------------------------------------------------------------------ */

  function buildPlayKeyboardRow(publicUrl) {
    if (!publicUrl || !publicUrl.startsWith('https://')) return null;
    return [
      {
        text: '▶️ Play FOX BINGO',
        web_app: { url: publicUrl },
      },
    ];
  }

  function buildStartReplyMarkup(publicUrl, isAdmin) {
    const rows = [];
    const playRow = buildPlayKeyboardRow(publicUrl);
    if (playRow) {
      rows.push(playRow);
    }
    if (isAdmin) {
      rows.push([{ text: '🛡️ Admin Panel', callback_data: 'adm:menu' }]);
    }
    return rows.length > 0 ? { inline_keyboard: rows } : undefined;
  }

  function buildRequestPresetMarkup() {
    return {
      inline_keyboard: [
        [
          { text: '+50 Credits', callback_data: 'usr:req_amt:50' },
          { text: '+100 Credits', callback_data: 'usr:req_amt:100' },
          { text: '+250 Credits', callback_data: 'usr:req_amt:250' },
        ],
        [
          { text: '+500 Credits', callback_data: 'usr:req_amt:500' },
          { text: '+1000 Credits', callback_data: 'usr:req_amt:1000' },
        ],
        [{ text: '📊 My Credits & Requests', callback_data: 'usr:balance' }],
      ],
    };
  }

  function formatPlayerBalanceText(player) {
    const myRequests = store.requests.filter((r) => r.playerId === player.playerId).slice(0, 5);
    const lines = [
      'DIL BINGO · Academic Virtual Credits',
      '',
      `Player ID: ${player.playerId}`,
      `Username: ${formatUsernameDisplay(player.username, player.displayName)}`,
      `Tracked Virtual Credits: ${player.virtualCredits}`,
      `Account Status: ${player.isRestricted ? 'Restricted' : 'Active'}`,
      '',
      'Recent Virtual Credit Requests:',
    ];
    if (myRequests.length === 0) {
      lines.push('• None yet. Tap Request Virtual Credits or send /request 250.');
    } else {
      for (const req of myRequests) {
        lines.push(`• ${req.id} | +${req.requestedCredits} | ${req.status} | ${formatUtcTimestamp(req.createdAt)}`);
      }
    }
    lines.push('', 'Note: Academic virtual-credit demonstration only (no real money).');
    return lines.join('\n');
  }

  function buildAdminMainMenuView() {
    const pendingCount = store.requests.filter((r) => r.status === 'PENDING').length;
    const totalPlayers = Object.keys(store.players).length;
    const snap = getRoomSnapshot();
    const adminId = getConfiguredAdminTelegramId();

    const text = [
      '🛡️ DIL BINGO · Super Admin Panel',
      'Academic Virtual-Credit Demonstration',
      '',
      `Verified Super Admin ID: ${adminId}`,
      `Pending Requests: ${pendingCount}`,
      `Tracked Players: ${totalPlayers}`,
      `Active Room: #${snap.roomNumber} (${snap.phase} · ${snap.playersCount}/${snap.maxPlayers})`,
      '',
      'Select an Admin Menu section:',
    ].join('\n');

    const reply_markup = {
      inline_keyboard: [
        [{ text: '1. 📊 Admin Dashboard', callback_data: 'adm:dash' }],
        [{ text: `2. ⏳ Pending Virtual Credit Requests (${pendingCount})`, callback_data: 'adm:pend:0' }],
        [{ text: '3. 📜 Request History', callback_data: 'adm:hist:0' }],
        [{ text: '4. 👥 Player Management', callback_data: 'adm:pl:l:0' }],
        [{ text: '5. 🎲 Game Statistics', callback_data: 'adm:stats' }],
        [{ text: '🔄 Refresh Menu', callback_data: 'adm:menu' }],
      ],
    };
    return { text, reply_markup };
  }

  function buildAdminDashboardView() {
    const snap = getRoomSnapshot();
    const pending = store.requests.filter((r) => r.status === 'PENDING').length;
    const approved = store.requests.filter((r) => r.status === 'APPROVED').length;
    const rejected = store.requests.filter((r) => r.status === 'REJECTED').length;
    const playersList = Object.values(store.players);
    const restrictedCount = playersList.filter((p) => p.isRestricted).length;
    const totalGranted = playersList.reduce((sum, p) => sum + (Number(p.totalGrantedCredits) || 0), 0);

    const text = [
      '📊 1. ADMIN DASHBOARD',
      `Super Admin ID: ${getConfiguredAdminTelegramId()}`,
      '',
      'Virtual Credit Queue (Academic Demo):',
      `• Pending Requests: ${pending}`,
      `• Approved Requests: ${approved}`,
      `• Rejected Requests: ${rejected}`,
      `• Total Virtual Credits Granted: ${totalGranted}`,
      '',
      'Players Overview:',
      `• Registered Players: ${playersList.length}`,
      `• Restricted Players: ${restrictedCount}`,
      '',
      'Live Multiplayer Room:',
      `• Room #${snap.roomNumber} · ${snap.phase} (${snap.secondsLeft}s)`,
      `• Active Seats: ${snap.playersCount} / ${snap.maxPlayers} (Humans: ${snap.humanPlayersCount})`,
      `• DERASH Pool: ${snap.derash} Virtual Credits`,
      `• Host Mode: ${snap.hostMode} (${snap.platform})`,
    ].join('\n');

    return {
      text,
      reply_markup: {
        inline_keyboard: [
          [{ text: `⏳ Review Pending (${pending})`, callback_data: 'adm:pend:0' }],
          [
            { text: '🎲 Game Statistics', callback_data: 'adm:stats' },
            { text: '🔄 Refresh', callback_data: 'adm:dash' },
          ],
          [{ text: '⬅️ Back to Admin Menu', callback_data: 'adm:menu' }],
        ],
      },
    };
  }

  function buildPendingRequestsView(page = 0) {
    const pending = store.requests.filter((r) => r.status === 'PENDING');
    const totalPages = Math.max(1, Math.ceil(pending.length / PAGE_SIZE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = pending.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

    const lines = [
      `⏳ 2. PENDING VIRTUAL CREDIT REQUESTS (${pending.length})`,
      pending.length > 0 ? `Page ${safePage + 1} of ${totalPages} — tap a request to review:` : '',
    ];

    if (slice.length === 0) {
      lines.push('No pending virtual credit requests right now.');
    } else {
      for (const req of slice) {
        lines.push(
          `• ${req.id} | ${req.playerId} | ${formatUsernameDisplay(req.username, req.displayName)} | +${req.requestedCredits} Credits | ${formatUtcTimestamp(req.createdAt)} | ${req.status}`
        );
      }
    }

    const keyboard = slice.map((req) => [
      {
        text: `🔎 ${req.id} · ${formatUsernameDisplay(req.username, req.displayName)} · +${req.requestedCredits}`,
        callback_data: `adm:rq:v:${req.id}`,
      },
    ]);

    const navRow = [];
    if (safePage > 0) navRow.push({ text: '⬅️ Prev', callback_data: `adm:pend:${safePage - 1}` });
    if (safePage + 1 < totalPages) navRow.push({ text: 'Next ➡️', callback_data: `adm:pend:${safePage + 1}` });
    if (navRow.length > 0) keyboard.push(navRow);

    keyboard.push([
      { text: '🔄 Refresh', callback_data: `adm:pend:${safePage}` },
      { text: '⬅️ Admin Menu', callback_data: 'adm:menu' },
    ]);

    return {
      text: lines.filter(Boolean).join('\n'),
      reply_markup: { inline_keyboard: keyboard },
    };
  }

  function buildRequestDetailText(req) {
    const lines = [
      `📄 VIRTUAL CREDIT REQUEST · ${req.id}`,
      '',
      `Player ID: ${req.playerId}${req.telegramUserId ? ` (TG ${req.telegramUserId})` : ''}`,
      `Username: ${formatUsernameDisplay(req.username, req.displayName)}`,
      `Display Name: ${req.displayName || 'Player'}`,
      `Requested Virtual Credits: ${req.requestedCredits}`,
      `Request Date: ${formatUtcTimestamp(req.createdAt)}`,
      `Status: ${req.status}`,
    ];
    if (req.status !== 'PENDING') {
      lines.push(
        '',
        `Decision: ${req.decision || req.status}`,
        `Admin ID: ${req.reviewedByAdminId || 'N/A'}`,
        `Decision Time: ${formatUtcTimestamp(req.reviewedAt)}`
      );
    }
    return lines.join('\n');
  }

  function buildRequestDetailView(requestId) {
    const req = store.requests.find((r) => r.id === requestId);
    if (!req) {
      return {
        text: `Request ${requestId} was not found.`,
        reply_markup: {
          inline_keyboard: [[{ text: '⬅️ Back to Pending', callback_data: 'adm:pend:0' }]],
        },
      };
    }

    const keyboard = [];
    if (req.status === 'PENDING') {
      keyboard.push([
        { text: '✅ Approve', callback_data: `adm:rq:aa:${req.id}` },
        { text: '❌ Reject', callback_data: `adm:rq:ra:${req.id}` },
      ]);
      keyboard.push([{ text: '⬅️ Back to Pending', callback_data: 'adm:pend:0' }]);
    } else {
      keyboard.push([
        { text: '📜 Request History', callback_data: 'adm:hist:0' },
        { text: '🏠 Admin Menu', callback_data: 'adm:menu' },
      ]);
    }

    return {
      text: buildRequestDetailText(req),
      reply_markup: { inline_keyboard: keyboard },
    };
  }

  function buildRequestConfirmationView(requestId, actionType) {
    const req = store.requests.find((r) => r.id === requestId);
    if (!req) {
      return {
        ok: false,
        alert: `Request ${requestId} not found.`,
      };
    }
    if (req.status !== 'PENDING') {
      return {
        ok: false,
        alert: `Already ${req.status} by Admin ${req.reviewedByAdminId || 'N/A'}. Duplicate actions are blocked.`,
      };
    }

    const isApprove = actionType === 'APPROVE';
    const text = [
      isApprove ? '⚠️ CONFIRM VIRTUAL CREDIT APPROVAL' : '⚠️ CONFIRM VIRTUAL CREDIT REJECTION',
      '',
      `Request ID: ${req.id}`,
      `Player ID: ${req.playerId}`,
      `Username: ${formatUsernameDisplay(req.username, req.displayName)}`,
      `Requested Virtual Credits: ${req.requestedCredits}`,
      `Request Date: ${formatUtcTimestamp(req.createdAt)}`,
      `Current Status: ${req.status}`,
      '',
      isApprove
        ? `Confirm approving +${req.requestedCredits} virtual credits for this player?`
        : 'Confirm rejecting this virtual credit request?',
    ].join('\n');

    return {
      ok: true,
      text,
      reply_markup: {
        inline_keyboard: [
          [
            isApprove
              ? { text: `✅ Confirm Approve (+${req.requestedCredits})`, callback_data: `adm:rq:ac:${req.id}` }
              : { text: '❌ Confirm Reject', callback_data: `adm:rq:rc:${req.id}` },
          ],
          [{ text: '↩️ Cancel', callback_data: `adm:rq:v:${req.id}` }],
        ],
      },
    };
  }

  function buildRequestHistoryView(page = 0) {
    const decided = store.requests.filter((r) => r.status !== 'PENDING');
    const totalPages = Math.max(1, Math.ceil(decided.length / PAGE_SIZE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = decided.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

    const lines = [
      `📜 3. REQUEST HISTORY (${decided.length})`,
      decided.length > 0 ? `Page ${safePage + 1} of ${totalPages}:` : '',
    ];

    if (slice.length === 0) {
      lines.push('No approved or rejected requests recorded yet.');
    } else {
      for (const req of slice) {
        lines.push(
          `• ${req.id} | ${req.decision || req.status} | +${req.requestedCredits} | ${formatUsernameDisplay(req.username, req.displayName)} (${req.playerId}) | Admin ${req.reviewedByAdminId || 'N/A'} | ${formatUtcTimestamp(req.reviewedAt)}`
        );
      }
    }

    const keyboard = slice.map((req) => [
      {
        text: `${req.status === 'APPROVED' ? '✅' : '❌'} ${req.id} · ${formatUsernameDisplay(req.username, req.displayName)} · ${req.requestedCredits}`,
        callback_data: `adm:rq:v:${req.id}`,
      },
    ]);

    const navRow = [];
    if (safePage > 0) navRow.push({ text: '⬅️ Prev', callback_data: `adm:hist:${safePage - 1}` });
    if (safePage + 1 < totalPages) navRow.push({ text: 'Next ➡️', callback_data: `adm:hist:${safePage + 1}` });
    if (navRow.length > 0) keyboard.push(navRow);

    keyboard.push([
      { text: '🔄 Refresh', callback_data: `adm:hist:${safePage}` },
      { text: '⬅️ Admin Menu', callback_data: 'adm:menu' },
    ]);

    return {
      text: lines.filter(Boolean).join('\n'),
      reply_markup: { inline_keyboard: keyboard },
    };
  }

  function buildPlayerListView(page = 0) {
    const players = Object.values(store.players).sort((a, b) =>
      String(b.lastSeenAt || '').localeCompare(String(a.lastSeenAt || ''))
    );
    const totalPages = Math.max(1, Math.ceil(players.length / PAGE_SIZE));
    const safePage = Math.max(0, Math.min(page, totalPages - 1));
    const slice = players.slice(safePage * PAGE_SIZE, (safePage + 1) * PAGE_SIZE);

    const lines = [
      `👥 4. PLAYER MANAGEMENT (${players.length})`,
      players.length > 0 ? `Page ${safePage + 1} of ${totalPages} — select a player:` : '',
    ];

    if (slice.length === 0) {
      lines.push('No players recorded yet.');
    } else {
      for (const p of slice) {
        lines.push(
          `• ${p.refId} | ${p.playerId} | ${formatUsernameDisplay(p.username, p.displayName)} | Credits: ${p.virtualCredits} | ${p.isRestricted ? 'Restricted' : 'Active'}`
        );
      }
    }

    const keyboard = slice.map((p) => [
      {
        text: `${p.isRestricted ? '🚫' : '👤'} ${formatUsernameDisplay(p.username, p.displayName)} · ${p.virtualCredits} Cr`,
        callback_data: `adm:pl:v:${p.refId}`,
      },
    ]);

    const navRow = [];
    if (safePage > 0) navRow.push({ text: '⬅️ Prev', callback_data: `adm:pl:l:${safePage - 1}` });
    if (safePage + 1 < totalPages) navRow.push({ text: 'Next ➡️', callback_data: `adm:pl:l:${safePage + 1}` });
    if (navRow.length > 0) keyboard.push(navRow);

    keyboard.push([
      { text: '🔄 Refresh', callback_data: `adm:pl:l:${safePage}` },
      { text: '⬅️ Admin Menu', callback_data: 'adm:menu' },
    ]);

    return {
      text: lines.filter(Boolean).join('\n'),
      reply_markup: { inline_keyboard: keyboard },
    };
  }

  function buildPlayerDetailView(playerRef) {
    const p = findPlayerByRef(playerRef);
    if (!p) {
      return {
        text: 'Player record was not found.',
        reply_markup: {
          inline_keyboard: [[{ text: '⬅️ Back to Players', callback_data: 'adm:pl:l:0' }]],
        },
      };
    }

    const text = [
      `👤 PLAYER PROFILE · ${p.refId}`,
      '',
      `Player ID: ${p.playerId}`,
      `Telegram ID: ${p.telegramUserId || 'Browser Guest'}`,
      `Username: ${formatUsernameDisplay(p.username, p.displayName)}`,
      `Display Name: ${p.displayName}`,
      `Virtual Credits: ${p.virtualCredits}`,
      `Total Admin-Granted Credits: ${p.totalGrantedCredits}`,
      `Rounds Played: ${p.roundsPlayed}`,
      `Wins: ${p.winsCount} (Total Won: ${p.totalWonCredits})`,
      `Status: ${p.isRestricted ? '🚫 Restricted' : '✅ Active'}`,
      `Last Seen: ${formatUtcTimestamp(p.lastSeenAt)}`,
    ].join('\n');

    return {
      text,
      reply_markup: {
        inline_keyboard: [
          [
            { text: '➕ Grant +100 Virtual Credits', callback_data: `adm:pl:ga:${p.refId}` },
          ],
          [
            {
              text: p.isRestricted ? '✅ Unrestrict Player' : '🚫 Restrict Player',
              callback_data: `adm:pl:ba:${p.refId}`,
            },
          ],
          [{ text: '⬅️ Back to Players', callback_data: 'adm:pl:l:0' }],
        ],
      },
    };
  }

  function buildGameStatsView() {
    const snap = getRoomSnapshot();
    const gs = store.gameStats;
    const lines = [
      '🎲 5. GAME STATISTICS',
      '',
      'Live Room Status:',
      `• Room: #${snap.roomNumber}`,
      `• Phase: ${snap.phase} (${snap.secondsLeft}s remaining)`,
      `• Active Seats: ${snap.playersCount} / ${snap.maxPlayers} (Humans: ${snap.humanPlayersCount})`,
      `• Current Derash Pool: ${snap.derash} Virtual Credits`,
      '',
      'Cumulative Arena Metrics:',
      `• Rounds Completed: ${gs.totalRoundsCompleted}`,
      `• Total Balls Drawn: ${gs.totalBallsDrawn}`,
      `• Cartellas Locked: ${gs.totalCartellasLocked}`,
      `• Total Virtual Stakes: ${gs.totalStakesVirtualCredits}`,
      `• Total Derash Awarded: ${gs.totalDerashAwarded}`,
      `• Human Wins: ${gs.humanWins} | Bot Wins (0-human rounds): ${gs.botWins}`,
    ];

    if (Array.isArray(gs.recentWinners) && gs.recentWinners.length > 0) {
      lines.push('', 'Recent Winners:');
      for (const w of gs.recentWinners.slice(0, 3)) {
        lines.push(`• ${w.winnerName} · #${w.cartellaId} · ${w.patternName} · +${w.pot}`);
      }
    }

    return {
      text: lines.join('\n'),
      reply_markup: {
        inline_keyboard: [
          [{ text: '🔄 Refresh Stats', callback_data: 'adm:stats' }],
          [{ text: '⬅️ Back to Admin Menu', callback_data: 'adm:menu' }],
        ],
      },
    };
  }

  /* ------------------------------------------------------------------------
     Update Dispatcher (Shared by Production Polling & Unit Verification)
     ------------------------------------------------------------------------ */

  async function sendOrEditMessage(callTelegramApi, chatId, messageId, payload) {
    if (messageId) {
      try {
        await callTelegramApi('editMessageText', {
          chat_id: chatId,
          message_id: messageId,
          ...payload,
        });
        return;
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        if (msg.includes('message is not modified')) return;
      }
    }
    await callTelegramApi('sendMessage', {
      chat_id: chatId,
      ...payload,
    });
  }

  async function notifyPlayerDecision(callTelegramApi, req, decision) {
    const targetChatId = req.chatId || req.telegramUserId;
    if (!targetChatId) return false;
    const isApproved = decision === 'APPROVED';
    const text = isApproved
      ? [
          '✅ Virtual Credit Request Approved!',
          '',
          `Request ID: ${req.id}`,
          `Player ID: ${req.playerId}`,
          `Credited: +${req.requestedCredits} Virtual Credits`,
          `Decision: APPROVED`,
          `Admin ID: ${req.reviewedByAdminId}`,
          `Time: ${formatUtcTimestamp(req.reviewedAt)}`,
          '',
          'Academic virtual-credit demonstration — credits sync automatically in DIL BINGO.',
        ].join('\n')
      : [
          '❌ Virtual Credit Request Rejected',
          '',
          `Request ID: ${req.id}`,
          `Player ID: ${req.playerId}`,
          `Requested: ${req.requestedCredits} Virtual Credits`,
          `Decision: REJECTED`,
          `Admin ID: ${req.reviewedByAdminId}`,
          `Time: ${formatUtcTimestamp(req.reviewedAt)}`,
          '',
          'Academic virtual-credit demonstration.',
        ].join('\n');

    try {
      await callTelegramApi('sendMessage', {
        chat_id: targetChatId,
        text,
      });
      return true;
    } catch {
      return false;
    }
  }

  async function notifyAdminNewRequest(callTelegramApi, req) {
    const adminId = getConfiguredAdminTelegramId();
    if (!adminId || String(req.telegramUserId) === adminId) return;
    const text = [
      '🔔 New Virtual Credit Request',
      '',
      `Request ID: ${req.id}`,
      `Player ID: ${req.playerId}`,
      `Username: ${formatUsernameDisplay(req.username, req.displayName)}`,
      `Requested Virtual Credits: ${req.requestedCredits}`,
      `Request Date: ${formatUtcTimestamp(req.createdAt)}`,
      `Status: ${req.status}`,
    ].join('\n');

    await callTelegramApi('sendMessage', {
      chat_id: adminId,
      text,
      reply_markup: {
        inline_keyboard: [
          [{ text: `🔎 Review ${req.id}`, callback_data: `adm:rq:v:${req.id}` }],
          [{ text: '🛡️ Open Admin Menu', callback_data: 'adm:menu' }],
        ],
      },
    }).catch(() => {});
  }

  async function handleTelegramMessage(message, callTelegramApi) {
    if (!message || !message.chat?.id || typeof message.text !== 'string') return;
    const chatId = message.chat.id;
    const from = message.from || {};
    const parts = message.text.trim().split(/\s+/);
    const commandToken = parts[0].toLowerCase().split('@')[0];
    const snap = getRoomSnapshot();
    const isAdmin = isAuthorizedSuperAdmin(from.id, from);

    // Every admin command verifies the Telegram user ID against ADMIN_TELEGRAM_ID
    if (commandToken === '/admin') {
      if (!isAdmin) {
        await callTelegramApi('sendMessage', {
          chat_id: chatId,
          text: '⛔ Access Denied. You are not authorized to access DIL BINGO Admin controls.',
        });
        return;
      }
      const view = buildAdminMainMenuView();
      await callTelegramApi('sendMessage', {
        chat_id: chatId,
        ...view,
      });
      return;
    }

    if (commandToken === '/start') {
      upsertPlayerFromTelegram(from, chatId);
      const baseWelcome = isAdmin
        ? 'Welcome back, FOX BINGO Administrator!'
        : 'Welcome to FOX BINGO!';
      const intro = snap.publicUrl
        ? baseWelcome
        : `${baseWelcome}\n\n${getMissingUrlHelpMessage(snap.hostMode)}`;
      await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text: intro,
        reply_markup: buildStartReplyMarkup(snap.publicUrl, isAdmin),
      });
      return;
    }

    if (commandToken === '/status') {
      const playRow = buildPlayKeyboardRow(snap.publicUrl);
      await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text: `${getRoomStatusMessage()}\nHost Mode: ${snap.hostMode}`,
        reply_markup: playRow ? { inline_keyboard: [playRow] } : undefined,
      });
      return;
    }

    if (commandToken === '/url') {
      const text = snap.publicUrl
        ? `DIL BINGO Mini App URL (${snap.platform} · ${snap.hostMode}):\n${snap.publicUrl}\n\nUse this HTTPS URL in @BotFather (/newapp or /setmenubutton).`
        : getMissingUrlHelpMessage(snap.hostMode);
      const playRow = buildPlayKeyboardRow(snap.publicUrl);
      await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text,
        reply_markup: playRow ? { inline_keyboard: [playRow] } : undefined,
      });
      return;
    }

    if (commandToken === '/balance') {
      const player = upsertPlayerFromTelegram(from, chatId);
      if (!player) {
        await callTelegramApi('sendMessage', {
          chat_id: chatId,
          text: 'Could not identify your Telegram account.',
        });
        return;
      }
      await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text: formatPlayerBalanceText(player),
        reply_markup: buildRequestPresetMarkup(),
      });
      return;
    }

    if (commandToken === '/request' || commandToken === '/credits') {
      if (parts.length >= 2) {
        const result = createVirtualCreditRequest({
          from,
          chatId,
          requestedCredits: Number(parts[1]),
        });
        if (!result.ok) {
          await callTelegramApi('sendMessage', {
            chat_id: chatId,
            text: `⚠️ ${result.error}`,
          });
          return;
        }
        const req = result.request;
        await callTelegramApi('sendMessage', {
          chat_id: chatId,
          text: [
            '⏳ Virtual Credit Request Submitted',
            '',
            `Request ID: ${req.id}`,
            `Player ID: ${req.playerId}`,
            `Username: ${formatUsernameDisplay(req.username, req.displayName)}`,
            `Requested Virtual Credits: ${req.requestedCredits}`,
            `Request Date: ${formatUtcTimestamp(req.createdAt)}`,
            `Status: ${req.status}`,
            '',
            'Waiting for Super Admin approval.',
          ].join('\n'),
        });
        await notifyAdminNewRequest(callTelegramApi, req);
        return;
      }

      upsertPlayerFromTelegram(from, chatId);
      await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text: '💎 Request Academic Virtual Credits\n\nChoose an amount below or send /request <amount> (10–5000). No real money or payment processing is used.',
        reply_markup: buildRequestPresetMarkup(),
      });
    }
  }

  async function handleCallbackQuery(callbackQuery, callTelegramApi) {
    if (!callbackQuery || !callbackQuery.id) return;
    const data = typeof callbackQuery.data === 'string' ? callbackQuery.data : '';
    const from = callbackQuery.from || {};
    const chatId = callbackQuery.message?.chat?.id ?? from.id;
    const messageId = callbackQuery.message?.message_id;

    // Strict server-side Super Admin verification on EVERY adm:* callback action
    if (data.startsWith('adm:')) {
      if (!isAuthorizedSuperAdmin(from.id, from)) {
        await callTelegramApi('answerCallbackQuery', {
          callback_query_id: callbackQuery.id,
          text: '⛔ Access Denied. Super Admin only.',
          show_alert: true,
        }).catch(() => {});
        if (chatId) {
          await callTelegramApi('sendMessage', {
            chat_id: chatId,
            text: '⛔ Access Denied. You are not authorized to perform DIL BINGO Admin actions.',
          }).catch(() => {});
        }
        return;
      }

      if (data === 'adm:menu') {
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildAdminMainMenuView());
        return;
      }

      if (data === 'adm:dash') {
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildAdminDashboardView());
        return;
      }

      if (data === 'adm:stats') {
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildGameStatsView());
        return;
      }

      if (data.startsWith('adm:pend:')) {
        const page = Number(data.slice('adm:pend:'.length)) || 0;
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildPendingRequestsView(page));
        return;
      }

      if (data.startsWith('adm:hist:')) {
        const page = Number(data.slice('adm:hist:'.length)) || 0;
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildRequestHistoryView(page));
        return;
      }

      if (data.startsWith('adm:rq:v:')) {
        const reqId = data.slice('adm:rq:v:'.length);
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildRequestDetailView(reqId));
        return;
      }

      if (data.startsWith('adm:rq:aa:') || data.startsWith('adm:rq:ra:')) {
        const isApprove = data.startsWith('adm:rq:aa:');
        const reqId = data.slice(isApprove ? 'adm:rq:aa:'.length : 'adm:rq:ra:'.length);
        const confirmView = buildRequestConfirmationView(reqId, isApprove ? 'APPROVE' : 'REJECT');
        if (!confirmView.ok) {
          await callTelegramApi('answerCallbackQuery', {
            callback_query_id: callbackQuery.id,
            text: confirmView.alert,
            show_alert: true,
          }).catch(() => {});
          await sendOrEditMessage(callTelegramApi, chatId, messageId, buildRequestDetailView(reqId));
          return;
        }
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, {
          text: confirmView.text,
          reply_markup: confirmView.reply_markup,
        });
        return;
      }

      if (data.startsWith('adm:rq:ac:') || data.startsWith('adm:rq:rc:')) {
        const isApprove = data.startsWith('adm:rq:ac:');
        const reqId = data.slice(isApprove ? 'adm:rq:ac:'.length : 'adm:rq:rc:'.length);
        const outcome = decideVirtualCreditRequest({
          requestId: reqId,
          decision: isApprove ? 'APPROVED' : 'REJECTED',
          adminUserId: from.id,
        });

        if (!outcome.ok) {
          await callTelegramApi('answerCallbackQuery', {
            callback_query_id: callbackQuery.id,
            text: outcome.error,
            show_alert: true,
          }).catch(() => {});
          await sendOrEditMessage(callTelegramApi, chatId, messageId, buildRequestDetailView(reqId));
          return;
        }

        const notified = await notifyPlayerDecision(callTelegramApi, outcome.request, outcome.request.decision);
        await callTelegramApi('answerCallbackQuery', {
          callback_query_id: callbackQuery.id,
          text: `${outcome.request.id} ${outcome.request.decision}.`,
        }).catch(() => {});

        const detailText = [
          buildRequestDetailText(outcome.request),
          '',
          `Player Notification: ${notified ? 'Sent via Telegram ✅' : 'Queued for WebApp / chat unreachable'}`,
          outcome.player ? `Updated Virtual Credits: ${outcome.player.virtualCredits}` : '',
        ]
          .filter(Boolean)
          .join('\n');

        await sendOrEditMessage(callTelegramApi, chatId, messageId, {
          text: detailText,
          reply_markup: {
            inline_keyboard: [
              [{ text: '⏳ Back to Pending Requests', callback_data: 'adm:pend:0' }],
              [
                { text: '📜 Request History', callback_data: 'adm:hist:0' },
                { text: '🏠 Admin Menu', callback_data: 'adm:menu' },
              ],
            ],
          },
        });
        return;
      }

      if (data.startsWith('adm:pl:l:')) {
        const page = Number(data.slice('adm:pl:l:'.length)) || 0;
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildPlayerListView(page));
        return;
      }

      if (data.startsWith('adm:pl:v:')) {
        const refId = data.slice('adm:pl:v:'.length);
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildPlayerDetailView(refId));
        return;
      }

      if (data.startsWith('adm:pl:ga:')) {
        const refId = data.slice('adm:pl:ga:'.length);
        const p = findPlayerByRef(refId);
        if (!p) {
          await callTelegramApi('answerCallbackQuery', {
            callback_query_id: callbackQuery.id,
            text: 'Player not found.',
            show_alert: true,
          }).catch(() => {});
          return;
        }
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, {
          text: [
            '⚠️ CONFIRM DIRECT VIRTUAL CREDIT GRANT',
            '',
            `Player ID: ${p.playerId}`,
            `Username: ${formatUsernameDisplay(p.username, p.displayName)}`,
            'Grant Amount: +100 Virtual Credits',
            '',
            'Confirm granting +100 academic virtual credits?',
          ].join('\n'),
          reply_markup: {
            inline_keyboard: [
              [{ text: '✅ Confirm +100 Credits', callback_data: `adm:pl:gc:${p.refId}` }],
              [{ text: '↩️ Cancel', callback_data: `adm:pl:v:${p.refId}` }],
            ],
          },
        });
        return;
      }

      if (data.startsWith('adm:pl:gc:')) {
        const refId = data.slice('adm:pl:gc:'.length);
        const res = adminGrantBonusCredits({ playerRef: refId, amount: 100, adminUserId: from.id });
        if (!res.ok) {
          await callTelegramApi('answerCallbackQuery', {
            callback_query_id: callbackQuery.id,
            text: res.error,
            show_alert: true,
          }).catch(() => {});
          return;
        }
        await notifyPlayerDecision(callTelegramApi, res.auditRecord, 'APPROVED');
        await callTelegramApi('answerCallbackQuery', {
          callback_query_id: callbackQuery.id,
          text: `Granted +100 virtual credits to ${res.player.playerId}.`,
        }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildPlayerDetailView(refId));
        return;
      }

      if (data.startsWith('adm:pl:ba:')) {
        const refId = data.slice('adm:pl:ba:'.length);
        const p = findPlayerByRef(refId);
        if (!p) {
          await callTelegramApi('answerCallbackQuery', {
            callback_query_id: callbackQuery.id,
            text: 'Player not found.',
            show_alert: true,
          }).catch(() => {});
          return;
        }
        await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
        const nextAction = p.isRestricted ? 'UNRESTRICT' : 'RESTRICT';
        await sendOrEditMessage(callTelegramApi, chatId, messageId, {
          text: [
            `⚠️ CONFIRM ${nextAction} PLAYER`,
            '',
            `Player ID: ${p.playerId}`,
            `Username: ${formatUsernameDisplay(p.username, p.displayName)}`,
            `Current Status: ${p.isRestricted ? 'Restricted' : 'Active'}`,
            '',
            p.isRestricted
              ? 'Restore this player’s room access?'
              : 'Restrict this player from locking cartellas or requesting credits?',
          ].join('\n'),
          reply_markup: {
            inline_keyboard: [
              [
                {
                  text: p.isRestricted ? '✅ Confirm Unrestrict' : '🚫 Confirm Restrict',
                  callback_data: `adm:pl:bc:${p.refId}`,
                },
              ],
              [{ text: '↩️ Cancel', callback_data: `adm:pl:v:${p.refId}` }],
            ],
          },
        });
        return;
      }

      if (data.startsWith('adm:pl:bc:')) {
        const refId = data.slice('adm:pl:bc:'.length);
        const res = adminTogglePlayerRestriction({ playerRef: refId, adminUserId: from.id });
        if (!res.ok) {
          await callTelegramApi('answerCallbackQuery', {
            callback_query_id: callbackQuery.id,
            text: res.error,
            show_alert: true,
          }).catch(() => {});
          return;
        }
        const targetChat = res.player.chatId || res.player.telegramUserId;
        if (targetChat) {
          await callTelegramApi('sendMessage', {
            chat_id: targetChat,
            text: res.player.isRestricted
              ? '🚫 Your DIL BINGO demo account has been restricted by the Super Admin.'
              : '✅ Your DIL BINGO demo account restriction has been lifted by the Super Admin.',
          }).catch(() => {});
        }
        await callTelegramApi('answerCallbackQuery', {
          callback_query_id: callbackQuery.id,
          text: res.player.isRestricted ? 'Player restricted.' : 'Player unrestricted.',
        }).catch(() => {});
        await sendOrEditMessage(callTelegramApi, chatId, messageId, buildPlayerDetailView(refId));
        return;
      }

      await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
      return;
    }

    // Player callbacks (usr:*)
    if (data === 'usr:req_menu') {
      upsertPlayerFromTelegram(from, chatId);
      await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
      await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text: '💎 Request Academic Virtual Credits\n\nTap an amount below or send /request <amount> (10–5000).',
        reply_markup: buildRequestPresetMarkup(),
      });
      return;
    }

    if (data === 'usr:balance') {
      const player = upsertPlayerFromTelegram(from, chatId);
      await callTelegramApi('answerCallbackQuery', { callback_query_id: callbackQuery.id }).catch(() => {});
      if (player) {
        await callTelegramApi('sendMessage', {
          chat_id: chatId,
          text: formatPlayerBalanceText(player),
          reply_markup: buildRequestPresetMarkup(),
        });
      }
      return;
    }

    if (data.startsWith('usr:req_amt:')) {
      const amount = Number(data.slice('usr:req_amt:'.length));
      const result = createVirtualCreditRequest({
        from,
        chatId,
        requestedCredits: amount,
      });
      if (!result.ok) {
        await callTelegramApi('answerCallbackQuery', {
          callback_query_id: callbackQuery.id,
          text: result.error,
          show_alert: true,
        }).catch(() => {});
        return;
      }
      const req = result.request;
      await callTelegramApi('answerCallbackQuery', {
        callback_query_id: callbackQuery.id,
        text: `Request ${req.id} submitted (+${req.requestedCredits} credits).`,
      }).catch(() => {});
      await callTelegramApi('sendMessage', {
        chat_id: chatId,
        text: [
          '⏳ Virtual Credit Request Submitted',
          '',
          `Request ID: ${req.id}`,
          `Player ID: ${req.playerId}`,
          `Username: ${formatUsernameDisplay(req.username, req.displayName)}`,
          `Requested Virtual Credits: ${req.requestedCredits}`,
          `Request Date: ${formatUtcTimestamp(req.createdAt)}`,
          `Status: ${req.status}`,
          '',
          'Waiting for Super Admin approval.',
        ].join('\n'),
      });
      await notifyAdminNewRequest(callTelegramApi, req);
    }
  }

  async function processTelegramUpdate(update, callTelegramApi) {
    if (!update || typeof update !== 'object') return;
    if (update.message) {
      await handleTelegramMessage(update.message, callTelegramApi);
    } else if (update.callback_query) {
      await handleCallbackQuery(update.callback_query, callTelegramApi);
    }
  }

  let activeStopPollingFn = null;

  function startTelegramBotPolling({ resolveTelegramWebAppUrl }) {
    const botToken =
      typeof process.env.TELEGRAM_BOT_TOKEN === 'string'
        ? process.env.TELEGRAM_BOT_TOKEN.trim()
        : '';

    if (!botToken) {
      console.log('Telegram Bot inactive (set TELEGRAM_BOT_TOKEN to enable).');
      return;
    }

    if (typeof fetch !== 'function') {
      console.warn('Telegram Bot skipped: global fetch requires Node.js 18+.');
      return;
    }

    const apiBase = `https://api.telegram.org/bot${botToken}`;
    const sanitizeError = (err) => {
      const msg = err && err.message ? String(err.message) : String(err || 'Unknown error');
      return msg.replaceAll(botToken, '[REDACTED]');
    };

    async function callTelegramApi(method, payload = {}, timeoutMs = 15000) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetch(`${apiBase}/${method}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
          signal: controller.signal,
        });
        if (!response.ok) {
          throw new Error(`Telegram API HTTP ${response.status} on ${method}`);
        }
        const data = await response.json();
        if (!data || !data.ok) {
          throw new Error(`Telegram API rejected ${method}`);
        }
        return data.result;
      } finally {
        clearTimeout(timer);
      }
    }

    let menuButtonSyncedUrl = null;
    async function syncMenuButtonIfNeeded() {
      const webAppUrl = resolveTelegramWebAppUrl();
      if (!webAppUrl || !webAppUrl.startsWith('https://') || webAppUrl === menuButtonSyncedUrl) {
        return;
      }
      menuButtonSyncedUrl = webAppUrl;
      await callTelegramApi('setChatMenuButton', {
        menu_button: {
          type: 'web_app',
          text: '▶️ Play FOX BINGO',
          web_app: { url: webAppUrl },
        },
      }).catch(() => {});
    }

    let offset = 0;
    let backoffMs = 2000;
    let pollingStarted = false;
    activeStopPollingFn = () => {
      pollingStarted = false;
    };

    async function runPollingLoop() {
      try {
        await callTelegramApi('deleteWebhook', { drop_pending_updates: false });
        await syncMenuButtonIfNeeded();
      } catch (err) {
        console.warn('Telegram Bot initialization warning:', sanitizeError(err));
      }

      pollingStarted = true;
      console.log(
        `Telegram Bot launcher active (polling /start, /request, /balance, /status, /url, /admin; superAdmin=${isAdminTelegramConfigured() ? 'configured' : 'not-set'}).`
      );

      while (pollingStarted) {
        try {
          await syncMenuButtonIfNeeded();
          const updates = await callTelegramApi(
            'getUpdates',
            {
              offset,
              timeout: 25,
              allowed_updates: ['message', 'callback_query'],
            },
            35000
          );
          backoffMs = 2000;
          if (Array.isArray(updates)) {
            for (const update of updates) {
              if (typeof update.update_id === 'number') {
                offset = Math.max(offset, update.update_id + 1);
              }
              await processTelegramUpdate(update, callTelegramApi).catch((err) => {
                console.warn('Telegram Bot update error:', sanitizeError(err));
              });
            }
          }
        } catch (err) {
          if (!pollingStarted) break;
          if (!(err && err.name === 'AbortError')) {
            console.warn('Telegram Bot polling error:', sanitizeError(err));
          }
          await new Promise((resolve) => setTimeout(resolve, backoffMs));
          backoffMs = Math.min(30000, backoffMs * 2);
        }
      }
    }

    runPollingLoop().catch((err) => {
      console.warn('Telegram Bot stopped:', sanitizeError(err));
    });
  }

  function stopTelegramBotPolling() {
    if (typeof activeStopPollingFn === 'function') {
      activeStopPollingFn();
    }
  }

  return {
    getStoreSnapshot: () => JSON.parse(JSON.stringify(store)),
    upsertPlayerFromTelegram,
    upsertPlayerFromWebSocket,
    isPlayerRestricted,
    getPendingGrantsForPlayer,
    acknowledgeGrantsForPlayer,
    recordCartellaLocked,
    recordBallDrawn,
    recordRoundWinner,
    createVirtualCreditRequest,
    decideVirtualCreditRequest,
    adminGrantBonusCredits,
    adminTogglePlayerRestriction,
    processTelegramUpdate,
    startTelegramBotPolling,
    stopTelegramBotPolling,
  };
}
