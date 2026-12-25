import { classifyDelay, type OrderEvent } from './delay.js';
import { isEtaUnavailableStatus } from './grounding.js';

export type ExecuteSupportTool = (name: string, args: Record<string, unknown>) => Promise<unknown>;

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? value as Record<string, unknown> : {};
}

function isLatenessQuestion(question: string): boolean {
  return /late|delay|taking long|when will|how long/i.test(question);
}

function delayMessage(reason: string): string {
  const messages: Record<string, string> = {
    RESTAURANT_PREP_DELAY: 'The recorded delay reason is restaurant preparation.',
    NO_RIDER_AVAILABLE: 'The recorded delay reason is rider availability.',
    OFFERS_TIMED_OUT: 'The recorded delay reason is timed out rider offers.',
    RIDER_TRAVEL_DELAY: 'The recorded delay reason is rider travel.',
    PAYMENT_DELAY: 'The recorded delay reason is payment processing.',
  };
  return messages[reason] ?? 'No delay reason is recorded.';
}

export async function fallbackAnswer(question: string, orderId: string, executeTool: ExecuteSupportTool): Promise<string> {
  const args = { order_id: orderId };
  const status = record(await executeTool('get_order_status', args));
  if (typeof status.status !== 'string') return 'The order status is not available in the order records.';
  const parts = [`The latest recorded order status is ${status.status}.`];
  if (!isEtaUnavailableStatus(status.status)) {
    const eta = record(await executeTool('get_rider_eta', args));
    if (typeof eta.eta_minutes === 'number') parts.push(`The estimated delivery time is about ${eta.eta_minutes} minutes.`);
  }
  if (isLatenessQuestion(question)) {
    const events = await executeTool('get_order_timeline', args) as OrderEvent[];
    const reason = record(status).delay_reason;
    const selected = typeof reason === 'string' && reason !== 'NONE' ? reason : classifyDelay(events);
    parts.push(delayMessage(selected));
  }
  return parts.join(' ');
}
