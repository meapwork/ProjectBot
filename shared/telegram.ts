/** Status of the opt-in Telegram bridge (docs/TELEGRAM.md). Never includes the bot token. */
export interface TelegramStatus {
  /** A verified @BotFather token is stored (sealed with the vault key). */
  configured: boolean;
  /** Outbound polling is active. */
  enabled: boolean;
  /** Verified Telegram bot username (without @), e.g. "my_projectbot". */
  botUsername: string | null;
  /** Display label of the paired private chat, e.g. "Alex (@alex)", or null when unpaired. */
  pairedChat: { label: string; pairedAt: string } | null;
  /** Active single-use pairing code while waiting for `/pair <code>` from a private chat. */
  pairing: { code: string; expiresAt: string } | null;
  /** IDs of bots that may be reached from Telegram. */
  bots: number[];
  /** Currently active bot ID for plain messages in Telegram, if any. */
  activeBotId: number | null;
  /** Last polling error (token always redacted), or null when healthy. */
  error: string | null;
}

export interface TelegramConfigInput {
  /** New @BotFather token to verify and seal. Omit to keep existing token. */
  token?: string;
  enabled?: boolean;
  bots?: number[];
}
