import { z } from 'zod';

export const instant = z.string().datetime({ offset: true });
/** A client-chosen id that makes a retried write safe. */
export const operation = z.object({ operationId: z.string().uuid() });
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
