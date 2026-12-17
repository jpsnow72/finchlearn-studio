import { useCallback, useEffect, useState } from "react";
import { endTour, isTourActive, startTour, subscribeTour, tourLauncher } from "./controller.js";
import { FILMCRAFT_TOUR_STEPS } from "./steps.js";
import { markTourSeen, shouldShowTourOffer } from "./storage.js";

export interface FilmCraftTourOverlayProps {
  userId?: string;
}

export function FilmCraftTourOverlay({ userId }: FilmCraftTourOverlayProps) {
  const [offerOpen, setOfferOpen] = useState(() => shouldShowTourOffer(userId));
  const [active, setActive] = useState(() => isTourActive());
  const [stepIndex, setStepIndex] = useState(0);

  useEffect(() => {
    return subscribeTour((event) => {
      if (event === "start") {
        setOfferOpen(false);
        setStepIndex(0);
        setActive(true);
      } else {
        setActive(false);
      }
    });
  }, []);

  const finishAndMarkSeen = useCallback(() => {
    markTourSeen(userId);
    setOfferOpen(false);
    endTour();
    const launcher = tourLauncher();
    if (launcher && document.contains(launcher)) {
      launcher.focus();
    }
  }, [userId]);

  useEffect(() => {
    if (!active && !offerOpen) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        finishAndMarkSeen();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [active, offerOpen, finishAndMarkSeen]);

  if (offerOpen && !active) {
    return (
      <div
        className="filmcraft-tour-offer"
        data-testid="filmcraft-tour-offer"
        role="dialog"
        aria-modal="true"
        aria-label="FinchVideo workspace tour"
      >
        <div className="filmcraft-tour-card">
          <h2>Take a quick tour of FinchVideo?</h2>
          <p>
            Learn how to pick or upload media, build your timeline, add captions, preview, and
            save to the shared library in 6 quick steps.
          </p>
          <div className="filmcraft-tour-actions">
            <button
              type="button"
              className="primary"
              data-testid="filmcraft-tour-accept"
              onClick={(event) => {
                setOfferOpen(false);
                startTour(event.currentTarget);
              }}
            >
              Show me around
            </button>
            <button
              type="button"
              data-testid="filmcraft-tour-dismiss"
              onClick={finishAndMarkSeen}
            >
              Skip tour
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (!active) return null;

  const step = FILMCRAFT_TOUR_STEPS[stepIndex] ?? FILMCRAFT_TOUR_STEPS[0];
  const isFirst = stepIndex === 0;
  const isLast = stepIndex >= FILMCRAFT_TOUR_STEPS.length - 1;
  const targetEl =
    typeof document !== "undefined" ? document.querySelector(step.targetSelector) : null;

  return (
    <div
      className="filmcraft-tour-overlay"
      data-testid="filmcraft-tour-overlay"
      role="dialog"
      aria-modal="true"
      aria-label={`Tour step ${stepIndex + 1} of ${FILMCRAFT_TOUR_STEPS.length}: ${step.title}`}
      data-target-found={targetEl ? "true" : "false"}
    >
      <div className="filmcraft-tour-card">
        <div className="filmcraft-tour-progress">
          Step {stepIndex + 1} of {FILMCRAFT_TOUR_STEPS.length}
        </div>
        <h2>{step.title}</h2>
        <p>{step.body}</p>
        <div className="filmcraft-tour-actions">
          {!isFirst && (
            <button
              type="button"
              data-testid="filmcraft-tour-back"
              onClick={() => setStepIndex((i) => Math.max(0, i - 1))}
            >
              Back
            </button>
          )}
          <button
            type="button"
            data-testid="filmcraft-tour-skip"
            onClick={finishAndMarkSeen}
          >
            Skip
          </button>
          <button
            type="button"
            className="primary"
            data-testid="filmcraft-tour-next"
            onClick={() => {
              if (isLast) {
                finishAndMarkSeen();
              } else {
                setStepIndex((i) => Math.min(FILMCRAFT_TOUR_STEPS.length - 1, i + 1));
              }
            }}
          >
            {isLast ? "Finish" : "Next"}
          </button>
        </div>
      </div>
    </div>
  );
}
