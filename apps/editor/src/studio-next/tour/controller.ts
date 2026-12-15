export type TourEvent = "start" | "end";

type Listener = (event: TourEvent) => void;

const listeners = new Set<Listener>();
let active = false;
let launcher: HTMLElement | null = null;

export function isTourActive(): boolean {
  return active;
}

export function tourLauncher(): HTMLElement | null {
  return launcher;
}

export function startTour(launcherEl?: HTMLElement | null): void {
  if (active) return;
  active = true;
  launcher =
    launcherEl ??
    (document.activeElement instanceof HTMLElement ? document.activeElement : null);
  for (const fn of listeners) fn("start");
}

export function endTour(): void {
  if (!active) return;
  active = false;
  for (const fn of listeners) fn("end");
}

export function subscribeTour(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}
