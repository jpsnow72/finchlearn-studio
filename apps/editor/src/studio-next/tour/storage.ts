export const TOUR_ID = "filmcraft.v1";
export const TOUR_SEEN_KEY = `finch-studio.tour.${TOUR_ID}.seen`;
export const TOUR_SESSION_KEY = `finch-studio.tour.${TOUR_ID}.session-dismissed`;

function seenKeyFor(userId?: string): string {
  return userId ? `${TOUR_SEEN_KEY}.${userId}` : TOUR_SEEN_KEY;
}

export function hasSeenTour(userId?: string): boolean {
  try {
    return localStorage.getItem(seenKeyFor(userId)) === "1";
  } catch {
    return false;
  }
}

export function markTourSeen(userId?: string): void {
  try {
    localStorage.setItem(seenKeyFor(userId), "1");
  } catch {
    // Storage unavailable (private mode, quota) — non-fatal.
  }
}

export function clearTourSeen(userId?: string): void {
  try {
    localStorage.removeItem(seenKeyFor(userId));
  } catch {
    // ignore
  }
  clearTourSessionDismissed();
}

export function hasTourSessionDismissed(): boolean {
  try {
    return sessionStorage.getItem(TOUR_SESSION_KEY) === "1";
  } catch {
    return false;
  }
}

export function markTourSessionDismissed(): void {
  try {
    sessionStorage.setItem(TOUR_SESSION_KEY, "1");
  } catch {
    // ignore
  }
}

export function clearTourSessionDismissed(): void {
  try {
    sessionStorage.removeItem(TOUR_SESSION_KEY);
  } catch {
    // ignore
  }
}

export function shouldShowTourOffer(userId?: string): boolean {
  return !hasSeenTour(userId) && !hasTourSessionDismissed();
}
