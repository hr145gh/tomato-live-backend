import { describe, expect, it } from 'vitest';
import { calculateEta, distanceKm } from '../src/lib/eta.js';

describe('distanceKm', () => {
  it('returns zero for the same point', () => {
    expect(distanceKm({ lat: 12, lng: 77 }, { lat: 12, lng: 77 })).toBe(0);
  });

  it('calculates the distance along the equator', () => {
    expect(distanceKm({ lat: 0, lng: 0 }, { lat: 0, lng: 1 })).toBeCloseTo(111.195, 2);
  });
});

describe('calculateEta', () => {
  const restaurant = { lat: 0, lng: 0 };
  const dropoff = { lat: 0, lng: 0.01 };

  it('uses restaurant to dropoff when rider location is unavailable', () => {
    const eta = calculateEta(restaurant, dropoff, null, false);
    expect(eta.eta_seconds).toBeGreaterThan(60);
    expect(eta.eta_minutes).toBe(Math.ceil(eta.eta_seconds / 60));
  });

  it('uses rider to dropoff after pickup', () => {
    const eta = calculateEta(restaurant, dropoff, { lat: 0, lng: 0.005 }, true);
    expect(eta.eta_seconds).toBeGreaterThanOrEqual(60);
    expect(eta.eta_minutes).toBe(Math.ceil(eta.eta_seconds / 60));
  });

  it('enforces the one minute minimum', () => {
    expect(calculateEta(restaurant, restaurant, null, false)).toEqual({ eta_seconds: 60, eta_minutes: 1 });
  });

  it('adds rider to restaurant and restaurant to dropoff before pickup', () => {
    const eta = calculateEta(restaurant, dropoff, { lat: 0, lng: -0.01 }, false);
    expect(eta.eta_seconds).toBeGreaterThan(60);
    expect(eta.eta_minutes).toBe(Math.ceil(eta.eta_seconds / 60));
  });
});
