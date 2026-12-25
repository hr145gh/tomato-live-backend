import { describe, expect, it } from 'vitest';
import { hasUngroundedStatus } from '../src/modules/support/grounding.js';

describe('hasUngroundedStatus', () => {
  it('accepts a status present in the tool data regardless of letter case', () => {
    expect(hasUngroundedStatus('The order is ready.', ['READY'])).toBe(false);
    expect(hasUngroundedStatus('The order is PICKED_UP.', ['picked_up'])).toBe(false);
  });

  it('rejects a status absent from the tool data regardless of letter case', () => {
    expect(hasUngroundedStatus('Your order is Delivered.', ['READY'])).toBe(true);
  });

  it('does not treat status words inside other words as order states', () => {
    expect(hasUngroundedStatus('The order is already moving.', [])).toBe(false);
  });
});
