/**
 * SimpleAdvancedModeSwitch (issue #527): the pill toggle matching
 * Figma node 20:664 (Simple Studio -> Open in Advanced with hover/focus
 * tooltip 20:672) and node 19:26 (Back to Simple <- Advanced NLE).
 *
 * Switches the live studio-next workspace between Simple and Advanced
 * views over the exact same shared NLE state with zero export or
 * conversion step in between.
 */
import { useId, useState } from "react";

export interface SimpleAdvancedModeSwitchProps {
  mode: "simple" | "advanced";
  onModeChange: (mode: "simple" | "advanced") => void;
  /** Optional override to keep the Open in Advanced tooltip visible
   * for design verification or onboarding focus states. */
  forceTooltip?: boolean;
}

export function SimpleAdvancedModeSwitch({
  mode,
  onModeChange,
  forceTooltip = false,
}: SimpleAdvancedModeSwitchProps) {
  const [showTooltip, setShowTooltip] = useState(false);
  const tooltipId = useId();
  const tooltipVisible = mode === "simple" && (forceTooltip || showTooltip);

  if (mode === "advanced") {
    return (
      <div
        className="fc-mode-switch"
        role="group"
        aria-label="Editor mode switch"
        data-testid="simple-advanced-mode-switch"
      >
        <button
          type="button"
          className="fc-mode-btn fc-mode-back"
          onClick={() => onModeChange("simple")}
          data-testid="back-to-simple-btn"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path
              d="M7.5 2.5L4 6L7.5 9.5M4.5 6H10"
              stroke="currentColor"
              strokeWidth="1.4"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
          <span>Back to Simple</span>
        </button>
        <span
          className="fc-mode-pill fc-mode-pill-advanced"
          aria-current="page"
          data-testid="advanced-mode-indicator"
        >
          <span className="fc-mode-dot" aria-hidden="true" />
          <span>Advanced NLE</span>
        </span>
      </div>
    );
  }

  return (
    <div
      className="fc-mode-switch-wrap"
      data-testid="simple-advanced-mode-switch"
    >
      <div className="fc-mode-switch" role="group" aria-label="Editor mode switch">
        <span className="fc-mode-pill fc-mode-pill-simple" aria-current="page">
          Simple Studio
        </span>
        <button
          type="button"
          className="fc-mode-btn fc-mode-open-advanced"
          data-testid="open-in-advanced-btn"
          aria-describedby={tooltipVisible ? tooltipId : undefined}
          onClick={() => onModeChange("advanced")}
          onMouseEnter={() => setShowTooltip(true)}
          onMouseLeave={() => setShowTooltip(false)}
          onFocus={() => setShowTooltip(true)}
          onBlur={() => setShowTooltip(false)}
        >
          <span>Open in Advanced</span>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path
              d="M3.5 8.5L8.5 3.5M4.5 3.5H8.5V7.5"
              stroke="currentColor"
              strokeWidth="1.5"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          </svg>
        </button>
      </div>
      {tooltipVisible && (
        <div
          id={tooltipId}
          role="tooltip"
          className="fc-open-advanced-tooltip"
          data-testid="open-in-advanced-tooltip"
        >
          <div className="fc-open-advanced-tooltip-head">
            <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden="true">
              <path
                d="M6.5 1L7.9 4.9L11.8 6.3L7.9 7.7L6.5 11.6L5.1 7.7L1.2 6.3L5.1 4.9L6.5 1Z"
                stroke="currentColor"
                strokeWidth="1.2"
                strokeLinejoin="round"
              />
            </svg>
            <span>Open in Advanced (FinchVideo NLE)</span>
          </div>
          <p>
            Opens this Studio timeline, R2 media, and captions in FinchVideo Advanced NLE
            (dual monitors, trim/split/snap) with no export step.
          </p>
        </div>
      )}
    </div>
  );
}
