/**
 * Card 49: the two additive mail routes Settings needs, kept here because card 49 may not touch web/src/api.ts
 * (asked in questions.md; they can move into BtdClient later). Same client, same auth, same errors.
 */
import type { BtdClient } from '../../api';
import type { MailSettings } from '../../ui/mail/model';

export type ServerSettings = MailSettings & { undoSendSeconds: number };
export type BlockedSender = { email: string; name: string | null; blockedAt: string };

type Request = { request<T>(path: string, init?: RequestInit & { query?: Record<string, string> }): Promise<T> };
const raw = (api: BtdClient) => api as unknown as Request;

/** GET /api/v1/mail/settings; an older server without undoSendSeconds reads as the default 10. */
export const getSettings = async (api: BtdClient): Promise<ServerSettings> => ({ undoSendSeconds: 10, ...(await api.mailSettings()) });
export const putSettings = async (api: BtdClient, s: ServerSettings): Promise<ServerSettings> => ({ undoSendSeconds: s.undoSendSeconds, ...(await api.mailSetSettings(s)) });
/** GET /api/v1/mail/senders?status=blocked: every blocked sender, also one with no mail left. */
export const blockedSenders = async (api: BtdClient) =>
  (await raw(api).request<{ senders: BlockedSender[] }>('/api/v1/mail/senders', { query: { status: 'blocked' } })).senders;
