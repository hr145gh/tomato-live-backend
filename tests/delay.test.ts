import { describe, expect, it } from 'vitest';
import {
  ASSIGN_LATE_SECONDS,
  PAYMENT_LATE_SECONDS,
  PREP_LATE_SECONDS,
  TRAVEL_LATE_SECONDS,
} from '../src/config.js';
import { classifyDelay, type OrderEvent } from '../src/modules/support/delay.js';

function event(type: string, seconds: number, from_status: string | null = null, to_status: string | null = null): OrderEvent {
  return { type, from_status, to_status, at: new Date(seconds * 1000) };
}

describe('classifyDelay', () => {
  it('classifies restaurant preparation delays', () => {
    expect(classifyDelay([
      event('STATUS_CHANGED', 0, 'PLACED', 'ACCEPTED'),
      event('STATUS_CHANGED', PREP_LATE_SECONDS + 1, 'ACCEPTED', 'READY'),
    ])).toBe('RESTAURANT_PREP_DELAY');
  });

  it('classifies rider availability delays', () => {
    expect(classifyDelay([event('NO_RIDER_AVAILABLE', 1)])).toBe('NO_RIDER_AVAILABLE');
    expect(classifyDelay([
      event('STATUS_CHANGED', 0, 'ACCEPTED', 'READY'),
      event('OFFER_ACCEPTED', ASSIGN_LATE_SECONDS + 1),
    ])).toBe('NO_RIDER_AVAILABLE');
  });

  it('classifies offers that timed out', () => {
    expect(classifyDelay([event('OFFER_EXPIRED', 1), event('OFFER_EXPIRED', 2)])).toBe('OFFERS_TIMED_OUT');
  });

  it('classifies rider travel delays', () => {
    expect(classifyDelay([
      event('STATUS_CHANGED', 0, 'READY', 'PICKED_UP'),
      event('STATUS_CHANGED', TRAVEL_LATE_SECONDS + 1, 'PICKED_UP', 'DELIVERED'),
    ])).toBe('RIDER_TRAVEL_DELAY');
  });

  it('classifies payment delays', () => {
    expect(classifyDelay([
      event('ORDER_CREATED', 0),
      event('PAYMENT_SUCCEEDED', PAYMENT_LATE_SECONDS + 1),
    ])).toBe('PAYMENT_DELAY');
  });

  it('returns NONE when no delay threshold is met', () => {
    expect(classifyDelay([])).toBe('NONE');
  });
});
