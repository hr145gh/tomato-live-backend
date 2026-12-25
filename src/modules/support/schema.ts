import { z } from '@hono/zod-openapi';

export const supportAskSchema = z.object({
  question: z.string().trim().min(1),
  order_id: z.uuid().optional(),
}).openapi('SupportAskRequest');

export const supportAnswerSchema = z.object({
  answer: z.string(),
  order_id: z.uuid().nullable(),
  sources: z.array(z.enum(['get_order_status', 'get_order_timeline', 'get_rider_eta'])),
  delay_reason: z.string(),
  answered_by: z.enum(['model', 'fallback']),
}).openapi('SupportAnswer');
