import { z } from 'zod';
import { btdTaskSchema } from '@btd/shared/task';
import { parseRepeat } from '@btd/shared/schedule';

export const instant = z.string().datetime({ offset: true });
const day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => {
  const date = new Date(`${s}T12:00:00Z`);
  return !Number.isNaN(date.valueOf()) && date.toISOString().slice(0, 10) === s;
}, 'Invalid calendar date');
export const fields = z.object({
  title: z.string().trim().min(1).max(10000).refine((s) => !/[\r\n]/.test(s)),
  notes: z.string().max(1000000),
  stage: btdTaskSchema.shape.stage,
  importance: btdTaskSchema.shape.importance,
  priorityScore: btdTaskSchema.shape.priorityScore,
  priorityCalculatedAt: btdTaskSchema.shape.priorityCalculatedAt,
  lastOpenedAt: btdTaskSchema.shape.lastOpenedAt,
  due: day.nullable(),
  repeat: z.string().max(200).refine((s) => parseRepeat(s) !== undefined, 'Invalid repeat').nullable(),
  tags: z.array(z.string().trim().min(1).max(200)).max(100),
  attachments: btdTaskSchema.shape.attachments.max(100),
  calendarEventId: z.string().max(2000).nullable(),
});
export const operation = z.object({ operationId: z.string().uuid() });
const captureLinks = z.object({ parentIds: z.array(z.string().uuid()).max(100).optional(), childIds: z.array(z.string().uuid()).max(100).optional() });
export const createInput = fields.partial().extend({
  title: fields.shape.title, portableId: z.string().uuid().optional(),
  recordedAt: instant.optional(), finishedAt: instant.nullable().optional(), editedAt: instant.optional(),
  // Native clients already queue a stable successor transaction locally.
  repeatHandled: z.boolean().optional(), historyManaged: z.boolean().optional(),
}).extend(operation.shape).extend(captureLinks.shape).strict();
export const updateInput = operation.extend({
  portableId: z.string().uuid(), expectedRevision: z.number().int().positive(),
  patch: fields.partial().strict(), editedAt: instant.optional(), finishedAt: instant.nullable().optional(),
  repeatHandled: z.boolean().optional(), historyManaged: z.boolean().optional(),
});
export const taskInput = operation.extend({ portableId: z.string().uuid(), expectedRevision: z.number().int().positive(), editedAt: instant.optional() });
export const linkInput = operation.extend({ childId: z.string().uuid(), parentId: z.string().uuid() });
export const eventSchema = z.object({ id: z.string().uuid(), taskId: z.string().uuid(), from: btdTaskSchema.shape.stage.nullable().optional(), to: btdTaskSchema.shape.stage, at: instant });
export const historySchema = z.object({
  id: z.string().uuid(), taskId: z.string().uuid(), at: instant, reason: z.string().max(1000),
  snapshot: btdTaskSchema.extend({ id: z.number().int().nullable().optional(), revision: z.number().int().min(0) }).nullable().optional(),
  losses: z.array(z.object({ field: z.string(), value: z.unknown(), at: instant })).max(100),
});
export class HttpError extends Error {
  constructor(readonly status: number, message: string) { super(message); }
}
