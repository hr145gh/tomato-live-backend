const orderStatuses = ['PLACED', 'ACCEPTED', 'READY', 'PICKED_UP', 'DELIVERED', 'CANCELLED'];
const etaUnavailableStatuses = new Set(['PLACED', 'DELIVERED', 'CANCELLED']);

export function hasUngroundedStatus(answer: string, groundedStatuses: Iterable<string>): boolean {
  const grounded = new Set([...groundedStatuses].map((status) => status.toUpperCase()));
  const mentioned = answer.match(/\b(?:PLACED|ACCEPTED|READY|PICKED_UP|DELIVERED|CANCELLED)\b/gi) ?? [];
  // Status words need tool evidence because the model can otherwise invent an order state.
  return mentioned.some((status) => orderStatuses.includes(status.toUpperCase()) && !grounded.has(status.toUpperCase()));
}

export function isEtaUnavailableStatus(status: unknown): boolean {
  return typeof status === 'string' && etaUnavailableStatuses.has(status.toUpperCase());
}

export function answerGivesEta(answer: string): boolean {
  return /\beta\b|\bestimated? delivery(?: time)?\b|\b\d+\s*(?:minutes?|mins?|hours?|hrs?)\b|\b(?:at|around|by)\s+\d{1,2}(?::\d{2})?\s*(?:am|pm)?\b/i.test(answer);
}
