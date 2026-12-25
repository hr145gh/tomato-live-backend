import { AVERAGE_SPEED_KMH } from '../config.js';

export type Coordinates = { lat: number; lng: number };

export function distanceKm(from: Coordinates, to: Coordinates): number {
  const earthRadiusKm = 6371;
  const radians = (degrees: number) => (degrees * Math.PI) / 180;
  const latDiff = radians(to.lat - from.lat);
  const lngDiff = radians(to.lng - from.lng);
  const startLat = radians(from.lat);
  const endLat = radians(to.lat);
  const a = Math.sin(latDiff / 2) ** 2 + Math.cos(startLat) * Math.cos(endLat) * Math.sin(lngDiff / 2) ** 2;
  return earthRadiusKm * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function calculateEta(
  restaurant: Coordinates,
  dropoff: Coordinates,
  rider: Coordinates | null,
  pickedUp: boolean,
): { eta_seconds: number; eta_minutes: number } {
  const deliveryDistance = distanceKm(restaurant, dropoff);
  const distance = !rider
    ? deliveryDistance
    : pickedUp
      ? distanceKm(rider, dropoff)
      : distanceKm(rider, restaurant) + deliveryDistance;
  const eta_seconds = Math.max(60, Math.ceil((distance / AVERAGE_SPEED_KMH) * 3600));
  return { eta_seconds, eta_minutes: Math.ceil(eta_seconds / 60) };
}
