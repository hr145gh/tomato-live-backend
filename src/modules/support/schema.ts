import { z } from '@hono/zod-openapi';

export function normalizeSupportAskBody(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) return input;
  const source = input as Record<string, unknown>;
  return {
    question: source.question ?? source.message ?? source.query ?? source.text ?? source.prompt,
    order_id: source.order_id ?? source.orderId,
  };
}

const normalizedSupportAskSchema = z.object({
  question: z.string().trim().min(1),
  order_id: z.uuid().optional(),
}).openapi('SupportAskRequest');

export const supportAskSchema = z.preprocess(normalizeSupportAskBody, normalizedSupportAskSchema)
  .describe('Accepts question/message/query/text/prompt and order_id/orderId.');

export const supportAnswerSchema = z.object({
  answer: z.string(),
  order_id: z.uuid().nullable(),
  sources: z.array(z.enum(['get_order_status', 'get_order_timeline', 'get_rider_eta'])),
  delay_reason: z.string(),
  answered_by: z.enum(['model', 'fallback']),
}).openapi('SupportAnswer');
