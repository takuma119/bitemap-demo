import { z } from 'zod';

export const bitesRuleKeySchema = z.enum(['stamp', 'chengju', 'first_visit', 'comment', 'levelup']);
export type BitesRuleKey = z.infer<typeof bitesRuleKeySchema>;

export const bitesRuleSchema = z.object({
  key: bitesRuleKeySchema,
  bites: z.number().int(),
  note: z.string().nullable(),
});
export type BitesRule = z.infer<typeof bitesRuleSchema>;

export const bitesSummarySchema = z.object({
  balance: z.number().int(),
  today: z.number().int(),
  cap: z.number().int(),
  streak: z.number().int().min(0).max(7),
  checkedInToday: z.boolean(),
  nextCheckinBites: z.number().int(),
  rules: z.array(bitesRuleSchema),
});
export type BitesSummary = z.infer<typeof bitesSummarySchema>;

export const bitesCheckInResultSchema = z.object({
  credited: z.number().int().min(0),
  streakIndex: z.number().int().min(1).max(7),
  already: z.boolean(),
});
export type BitesCheckInResult = z.infer<typeof bitesCheckInResultSchema>;

export const bitesLedgerInputSchema = z.object({
  cursor: z.string().max(256).optional(),
  limit: z.number().int().min(1).max(50).default(20),
});
export type BitesLedgerInput = z.infer<typeof bitesLedgerInputSchema>;

export const bitesLedgerItemSchema = z.object({
  id: z.string(),
  delta: z.number().int(),
  reason: z.string(),
  capped: z.boolean(),
  day: z.string(),
  createdAt: z.number().int(),
});
export type BitesLedgerItem = z.infer<typeof bitesLedgerItemSchema>;

export const bitesLedgerPageSchema = z.object({
  items: z.array(bitesLedgerItemSchema),
  nextCursor: z.string().nullable(),
});
export type BitesLedgerPage = z.infer<typeof bitesLedgerPageSchema>;
