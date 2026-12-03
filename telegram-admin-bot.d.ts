export interface RoomSnapshotInfo {
  roomNumber: number;
  phase: 'INTERMISSION' | 'LIVE';
  secondsLeft: number;
  playersCount: number;
  humanPlayersCount: number;
  maxPlayers: number;
  derash: number;
  hostMode: 'public-https' | 'preview-or-proxy' | 'local';
  platform: string;
  publicUrl: string | null;
}

export interface CreditGrantPayload {
  grantId: string;
  amount: number;
  label: string;
  decidedAt: string;
  adminId: string | null;
  totalVirtualCredits: number;
}

export interface BotAdminServiceOptions {
  stateFilePath?: string;
  getRoomSnapshot?: () => RoomSnapshotInfo;
  getRoomStatusMessage?: () => string;
  getMissingUrlHelpMessage?: (hostMode: string) => string;
  pushPlayerCreditsWs?: (playerId: string, grants: CreditGrantPayload[]) => boolean;
  pushPlayerRestrictionWs?: (playerId: string, isRestricted: boolean) => void;
}

export interface BotAdminService {
  getStoreSnapshot: () => Record<string, unknown>;
  upsertPlayerFromTelegram: (from: Record<string, unknown>, chatId: number | string) => unknown;
  upsertPlayerFromWebSocket: (params: {
    playerId: string;
    playerName: string;
    username?: string;
  }) => unknown;
  isPlayerRestricted: (playerId: string) => boolean;
  getPendingGrantsForPlayer: (playerId: string) => CreditGrantPayload[];
  acknowledgeGrantsForPlayer: (playerId: string, grantIds: string[]) => void;
  recordCartellaLocked: (params: { playerId?: string; stake: number; isBot: boolean }) => void;
  recordBallDrawn: () => void;
  recordRoundWinner: (params: {
    winnerPeerId: string;
    winnerName: string;
    cartellaId: number;
    pot: number;
    patternName: string;
    isBot: boolean;
  }) => void;
  createVirtualCreditRequest: (params: {
    from: Record<string, unknown>;
    chatId: number | string;
    requestedCredits: number;
  }) => Record<string, unknown>;
  decideVirtualCreditRequest: (params: {
    requestId: string;
    decision: 'APPROVED' | 'REJECTED';
    adminUserId: number | string;
  }) => Record<string, unknown>;
  adminGrantBonusCredits: (params: {
    playerRef: string;
    amount: number;
    adminUserId: number | string;
  }) => Record<string, unknown>;
  adminTogglePlayerRestriction: (params: {
    playerRef: string;
    adminUserId: number | string;
  }) => Record<string, unknown>;
  processTelegramUpdate: (
    update: Record<string, unknown>,
    callTelegramApi: (method: string, payload?: Record<string, unknown>) => Promise<unknown>
  ) => Promise<void>;
  startTelegramBotPolling: (params: { resolveTelegramWebAppUrl: () => string | null }) => void;
  stopTelegramBotPolling?: () => void;
}

export function getConfiguredAdminTelegramId(): string | null;
export function isAdminTelegramConfigured(): boolean;
export function isAuthorizedSuperAdmin(
  telegramUserId: number | string | null | undefined,
  fromObj?: Record<string, unknown> | null
): boolean;
export function createBotAdminService(options?: BotAdminServiceOptions): BotAdminService;
