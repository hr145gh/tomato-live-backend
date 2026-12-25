import {
  ASSIGN_LATE_SECONDS,
  PAYMENT_LATE_SECONDS,
  PREP_LATE_SECONDS,
  TRAVEL_LATE_SECONDS,
} from '../../config.js';

export type OrderEvent = {
  type: string;
  from_status: string | null;
  to_status: string | null;
  at: Date | string;
};

function durationSeconds(start: OrderEvent | undefined, end: OrderEvent | undefined): number {
  if (!start || !end) return 0;
  return (new Date(end.at).getTime() - new Date(start.at).getTime()) / 1000;
}

export function classifyDelay(events: OrderEvent[]): string {
  const accepted = events.find((event) => event.type === 'STATUS_CHANGED' && event.to_status === 'ACCEPTED');
  const ready = events.find((event) => event.type === 'STATUS_CHANGED' && event.to_status === 'READY');
  const pickedUp = events.find((event) => event.type === 'STATUS_CHANGED' && event.to_status === 'PICKED_UP');
  const delivered = events.find((event) => event.type === 'STATUS_CHANGED' && event.to_status === 'DELIVERED');
  const created = events.find((event) => event.type === 'ORDER_CREATED');
  const paid = events.find((event) => event.type === 'PAYMENT_SUCCEEDED');
  const offerAccepted = events.find((event) => event.type === 'OFFER_ACCEPTED');

  if (durationSeconds(accepted, ready) > PREP_LATE_SECONDS) return 'RESTAURANT_PREP_DELAY';
  if (events.some((event) => event.type === 'NO_RIDER_AVAILABLE') ||
    durationSeconds(ready, offerAccepted) > ASSIGN_LATE_SECONDS) return 'NO_RIDER_AVAILABLE';
  if (events.filter((event) => event.type === 'OFFER_EXPIRED').length >= 2) return 'OFFERS_TIMED_OUT';
  if (durationSeconds(pickedUp, delivered) > TRAVEL_LATE_SECONDS) return 'RIDER_TRAVEL_DELAY';
  if (durationSeconds(created, paid) > PAYMENT_LATE_SECONDS) return 'PAYMENT_DELAY';
  return 'NONE';
}
