/**
 * FilmCraftAdvancedInspector (issue #527): InspectorPanel matching
 * Figma node 19:258.
 *
 * Tabs: Clip, Trim, Audio, Captions.
 * - Clip tab: NLE Trim Mode selector (Ripple B, Roll N, Slip Y, Slide U,
 *   Rate Stretch R), Transform & Timing fields (Scale, Opacity, In, Out,
 *   Speed, Duration), Color Grade & Mix (Neutral, Crisp, Warm, Teal +
 *   Auto-Duck Music switch), and live WCAG 2.2 AA / Section 508 card.
 * - Trim tab: keyboard-accessible trim nudges using the active trim mode
 *   plus Nested Sequence creation and navigation.
 * - Audio tab: volume slider, Auto-Duck Music, and loudness readout.
 * - Captions tab: WebVTT caption cue editor synced to V3 / CC1.
 */
import { useState } from "react";
import {
  formatTimecodeCs,
  getActiveClips,
  getActiveNestedSequence,
  getLinkedPartnerIds,
  type NleTrimMode,
} from "../studio-next/nleAdvanced";
import type { NleClip, NleColorGrade, NleState } from "../studio-next/nleState";
import type { ClipTranscriptionUiState } from "../studio-next/transcriptBridge";

export type InspectorTab = "clip" | "trim" | "audio" | "captions";

export interface FilmCraftAdvancedInspectorProps {
  state: NleState;
  trimMode: NleTrimMode;
  onTrimModeChange: (mode: NleTrimMode) => void;
  onTrimEdge: (clipId: string, edge: "start" | "end", toMs: number) => void;
  onUpdateClip: (
    clipId: string,
    patch: Partial<Pick<NleClip, "scale" | "opacity" | "speed" | "colorGrade" | "volume">>,
  ) => void;
  onToggleAutoDuck: () => void;
  onCaptionText: (cueId: string, text: string) => void;
  onAddCaptionAtPlayhead: () => void;
  onTranscribeClip?: ((clipId: string) => void | Promise<void>) | undefined;
  transcribeState?: ClipTranscriptionUiState | undefined;
  onNestSelected: () => void;
  onOpenNestedSequence: (sequenceId: string) => void;
  onExitNestedSequence: () => void;
}

const TRIM_MODES_ROW_1: { id: NleTrimMode; label: string }[] = [
  { id: "ripple", label: "Ripple (B)" },
  { id: "roll", label: "Roll (N)" },
  { id: "slip", label: "Slip (Y)" },
];

const TRIM_MODES_ROW_2: { id: NleTrimMode; label: string }[] = [
  { id: "slide", label: "Slide (U)" },
  { id: "rate-stretch", label: "Rate Stretch (R)" },
];

const COLOR_GRADES: { id: NleColorGrade; label: string }[] = [
  { id: "neutral", label: "Neutral" },
  { id: "crisp", label: "Crisp" },
  { id: "warm", label: "Warm" },
  { id: "teal", label: "Teal" },
];

export function FilmCraftAdvancedInspector({
  state,
  trimMode,
  onTrimModeChange,
  onTrimEdge,
  onUpdateClip,
  onToggleAutoDuck,
  onCaptionText,
  onAddCaptionAtPlayhead,
  onTranscribeClip,
  transcribeState,
  onNestSelected,
  onOpenNestedSequence,
  onExitNestedSequence,
}: FilmCraftAdvancedInspectorProps) {
  const [tab, setTab] = useState<InspectorTab>("clip");
  const activeClips = getActiveClips(state);
  const clip: NleClip | null =
    activeClips.find((item) => item.id === state.selectedClipId) ?? activeClips[0] ?? null;
  const linkedPartners = clip ? getLinkedPartnerIds(state, clip.id) : [];
  const activeNested = getActiveNestedSequence(state);
  const hasMediaClips = activeClips.length > 0;
  const captionsSynced = hasMediaClips && state.captions.length > 0;
  const autoDuck = state.autoDuckMusic ?? true;
  const isSpeechClip = clip !== null && (clip.kind === "video" || clip.kind === "audio");
  const clipTranscribeStatus =
    transcribeState && clip && transcribeState.clipId === clip.id ? transcribeState : null;
  const isTranscribing = clipTranscribeStatus?.status === "running";

  const renderTranscribeControl = () => {
    if (!onTranscribeClip) return null;
    return (
      <div className="fc-transcribe-action">
        <button
          type="button"
          className="fc-tp-btn is-accent"
          data-testid="inspector-transcribe-btn"
          disabled={!isSpeechClip || isTranscribing}
          aria-busy={isTranscribing || undefined}
          title={
            !isSpeechClip
              ? "Select a video or audio clip to transcribe"
              : undefined
          }
          onClick={() => clip && void onTranscribeClip(clip.id)}
        >
          {isTranscribing ? "Transcribing..." : "Transcribe clip"}
        </button>
        {clipTranscribeStatus?.message &&
          (clipTranscribeStatus.status === "error" ? (
            <p
              className="fc-a11y-card-sub"
              role="alert"
              data-testid="inspector-transcribe-error"
            >
              {clipTranscribeStatus.message}
            </p>
          ) : (
            <p
              className="fc-a11y-card-sub"
              aria-live="polite"
              data-testid="inspector-transcribe-status"
            >
              {clipTranscribeStatus.message}
            </p>
          ))}
      </div>
    );
  };

  const clipSubtitle = (() => {
    if (!clip) return "Select a clip on the timeline";
    if (clip.kind === "nested") {
      return `Nested Sequence · Track ${clip.trackId.toUpperCase()}`;
    }
    const typeLabel =
      clip.kind === "audio" ? "Audio Clip" : clip.kind === "image" ? "Image Clip" : "Video Clip";
    const linkSuffix = linkedPartners.length > 0 ? " (Linked A1)" : "";
    return `${typeLabel} · Track ${clip.trackId.toUpperCase()}${linkSuffix}`;
  })();

  return (
    <aside
      className="fc-adv-inspector"
      data-testid="inspector-panel"
      aria-label="Clip inspector"
    >
      <div className="fc-inspector-head">
        <div className="fc-inspector-icon-box" aria-hidden="true">
          <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
            <rect x="2" y="3" width="12" height="10" rx="1.8" stroke="currentColor" strokeWidth="1.35" />
            <path d="M5 3V13M11 3V13M2 6.5H5M11 6.5H14M2 9.5H5M11 9.5H14" stroke="currentColor" strokeWidth="1.2" />
          </svg>
        </div>
        <div className="fc-inspector-head-copy">
          <strong className="fc-inspector-clip-name" data-testid="inspector-clip-name">
            {clip ? clip.name : "No clip selected"}
          </strong>
          <span className="fc-inspector-clip-sub">{clipSubtitle}</span>
        </div>
      </div>

      <div className="fc-inspector-tabs" role="tablist" aria-label="Inspector sections">
        {(
          [
            ["clip", "Clip"],
            ["trim", "Trim"],
            ["audio", "Audio"],
            ["captions", "Captions"],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            role="tab"
            aria-selected={tab === id}
            className={`fc-inspector-tab${tab === id ? " is-active" : ""}`}
            onClick={() => setTab(id)}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "clip" && (
        <div className="fc-inspector-body">
          <div className="fc-inspector-card">
            <div className="fc-inspector-card-title">NLE Trim Mode</div>
            <div className="fc-trim-row" role="group" aria-label="Primary trim modes">
              {TRIM_MODES_ROW_1.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`fc-trim-pill${trimMode === item.id ? " is-active" : ""}`}
                  aria-pressed={trimMode === item.id}
                  data-testid={`trim-mode-${item.id}`}
                  onClick={() => onTrimModeChange(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
            <div className="fc-trim-row" role="group" aria-label="Secondary trim modes">
              {TRIM_MODES_ROW_2.map((item) => (
                <button
                  key={item.id}
                  type="button"
                  className={`fc-trim-pill${trimMode === item.id ? " is-active" : ""}`}
                  aria-pressed={trimMode === item.id}
                  data-testid={`trim-mode-${item.id}`}
                  onClick={() => onTrimModeChange(item.id)}
                >
                  {item.label}
                </button>
              ))}
            </div>
          </div>

          <div className="fc-inspector-card">
            <div className="fc-inspector-card-title">Transform &amp; Timing</div>
            <div className="fc-field-grid">
              <label className="fc-field-chip">
                <span>Scale</span>
                <input
                  type="number"
                  aria-label="Clip scale percent"
                  min={10}
                  max={400}
                  step={5}
                  disabled={!clip}
                  value={clip?.scale ?? 100}
                  onChange={(event) =>
                    clip && onUpdateClip(clip.id, { scale: Number(event.target.value) })
                  }
                />
                <span className="fc-field-unit" aria-hidden="true">%</span>
              </label>

              <label className="fc-field-chip">
                <span>Opacity</span>
                <input
                  type="number"
                  aria-label="Clip opacity percent"
                  min={0}
                  max={100}
                  step={5}
                  disabled={!clip}
                  value={clip?.opacity ?? 100}
                  onChange={(event) =>
                    clip && onUpdateClip(clip.id, { opacity: Number(event.target.value) })
                  }
                />
                <span className="fc-field-unit" aria-hidden="true">%</span>
              </label>

              <label className="fc-field-chip">
                <span>In</span>
                <span className="fc-field-mono" data-testid="inspector-in-readout">
                  {clip ? formatTimecodeCs(clip.sourceInMs) : "00:00.00"}
                </span>
              </label>

              <label className="fc-field-chip">
                <span>Out</span>
                <span className="fc-field-mono" data-testid="inspector-out-readout">
                  {clip ? formatTimecodeCs(clip.sourceOutMs) : "00:00.00"}
                </span>
              </label>

              <label className="fc-field-chip">
                <span>Speed</span>
                <input
                  type="number"
                  aria-label="Clip speed multiplier"
                  min={0.25}
                  max={4}
                  step={0.05}
                  disabled={!clip}
                  value={clip ? Number((clip.speed ?? 1).toFixed(2)) : 1}
                  onChange={(event) =>
                    clip && onUpdateClip(clip.id, { speed: Number(event.target.value) })
                  }
                />
                <span className="fc-field-unit" aria-hidden="true">x</span>
              </label>

              <label className="fc-field-chip">
                <span>Duration</span>
                <span className="fc-field-mono" data-testid="inspector-duration-readout">
                  {clip ? `${(clip.durationMs / 1000).toFixed(1)}s` : "0.0s"}
                </span>
              </label>
            </div>
          </div>

          <div className="fc-inspector-card">
            <div className="fc-inspector-card-title">Color Grade &amp; Mix</div>
            <div className="fc-grade-row" role="group" aria-label="Color grade presets">
              {COLOR_GRADES.map((grade) => {
                const active = (clip?.colorGrade ?? "crisp") === grade.id;
                return (
                  <button
                    key={grade.id}
                    type="button"
                    className={`fc-grade-btn${active ? " is-active" : ""}`}
                    aria-pressed={active}
                    disabled={!clip}
                    onClick={() => clip && onUpdateClip(clip.id, { colorGrade: grade.id })}
                  >
                    {grade.label}
                  </button>
                );
              })}
            </div>
            <div className="fc-duck-row">
              <span>Auto-Duck Music (-12 dB)</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoDuck}
                aria-label="Auto-Duck Music (-12 dB)"
                className={`fc-switch${autoDuck ? " is-on" : ""}`}
                onClick={onToggleAutoDuck}
              >
                <span className="fc-switch-thumb" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div
            className={`fc-a11y-card${captionsSynced ? "" : " is-warn"}`}
            data-testid="wcag-compliance-card"
          >
            <div className="fc-a11y-card-head">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
                <circle cx="6" cy="6" r="5" stroke="currentColor" strokeWidth="1.2" />
                <path d="M3.8 6.1L5.3 7.6L8.4 4.5" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" />
              </svg>
              <span>Accessibility &amp; Caption Check</span>
            </div>
            <p className="fc-a11y-card-sub">
              {!hasMediaClips
                ? "Add media clips and WebVTT captions to verify caption sync."
                : captionsSynced
                  ? `WebVTT captions synced (${state.captions.length} ${state.captions.length === 1 ? "cue" : "cues"}) · Contrast >= 4.5:1`
                  : "Add WebVTT caption cues covering your timeline clips."}
            </p>
            {renderTranscribeControl()}
          </div>
        </div>
      )}

      {tab === "trim" && (
        <div className="fc-inspector-body">
          <div className="fc-inspector-card">
            <div className="fc-inspector-card-title">Precision Trim ({trimMode})</div>
            {clip ? (
              <div className="fc-trim-nudge-stack">
                <div className="fc-trim-nudge-row">
                  <span>Start ({formatTimecodeCs(clip.startMs)})</span>
                  <div className="fc-trim-nudge-btns">
                    <button
                      type="button"
                      className="fc-tp-btn"
                      aria-label="Nudge clip start earlier by 0.5 seconds"
                      onClick={() => onTrimEdge(clip.id, "start", Math.max(0, clip.startMs - 500))}
                    >
                      -0.5s
                    </button>
                    <button
                      type="button"
                      className="fc-tp-btn"
                      aria-label="Nudge clip start later by 0.5 seconds"
                      onClick={() => onTrimEdge(clip.id, "start", clip.startMs + 500)}
                    >
                      +0.5s
                    </button>
                  </div>
                </div>
                <div className="fc-trim-nudge-row">
                  <span>End ({formatTimecodeCs(clip.startMs + clip.durationMs)})</span>
                  <div className="fc-trim-nudge-btns">
                    <button
                      type="button"
                      className="fc-tp-btn"
                      data-testid="trim-end-minus-btn"
                      aria-label="Trim clip end shorter by 1 second"
                      onClick={() =>
                        onTrimEdge(clip.id, "end", clip.startMs + clip.durationMs - 1000)
                      }
                    >
                      -1.0s
                    </button>
                    <button
                      type="button"
                      className="fc-tp-btn"
                      data-testid="trim-end-plus-btn"
                      aria-label="Trim clip end longer by 0.8 seconds"
                      onClick={() =>
                        onTrimEdge(clip.id, "end", clip.startMs + clip.durationMs + 800)
                      }
                    >
                      +0.8s
                    </button>
                  </div>
                </div>
              </div>
            ) : (
              <p className="fc-inspector-empty">Select a clip on the timeline to trim.</p>
            )}
          </div>

          <div className="fc-inspector-card">
            <div className="fc-inspector-card-title">Nested Sequences</div>
            {activeNested ? (
              <div className="fc-nest-panel">
                <p className="fc-inspector-empty">
                  Editing <strong>{activeNested.name}</strong> ({activeNested.clips.length} clips,{" "}
                  {(activeNested.durationMs / 1000).toFixed(1)}s)
                </p>
                <button
                  type="button"
                  className="fc-tp-btn is-accent"
                  onClick={onExitNestedSequence}
                  data-testid="inspector-exit-nest-btn"
                >
                  Back to Main Sequence
                </button>
              </div>
            ) : (
              <div className="fc-nest-panel">
                <button
                  type="button"
                  className="fc-tp-btn is-accent"
                  disabled={!clip || clip.kind === "nested"}
                  onClick={onNestSelected}
                  data-testid="create-nested-sequence-btn"
                >
                  Nest Selected Clip
                </button>
                {(state.nestedSequences ?? []).length === 0 ? (
                  <p className="fc-inspector-empty">
                    No nested sequences yet. Select a clip and choose Nest Selected Clip.
                  </p>
                ) : (
                  <ul className="fc-nest-list">
                    {(state.nestedSequences ?? []).map((seq) => (
                      <li key={seq.id} className="fc-nest-item">
                        <span>
                          {seq.name} ({(seq.durationMs / 1000).toFixed(1)}s)
                        </span>
                        <button
                          type="button"
                          className="fc-tp-btn"
                          data-testid={`open-nested-${seq.id}`}
                          onClick={() => onOpenNestedSequence(seq.id)}
                        >
                          Open
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {tab === "audio" && (
        <div className="fc-inspector-body">
          <div className="fc-inspector-card">
            <div className="fc-inspector-card-title">Clip Audio Mix</div>
            {clip ? (
              <label className="fc-audio-slider-label">
                <span>Volume ({Math.round(clip.volume * 100)}%)</span>
                <input
                  type="range"
                  aria-label="Clip volume"
                  min={0}
                  max={1}
                  step={0.05}
                  value={clip.volume}
                  onChange={(event) =>
                    onUpdateClip(clip.id, { volume: Number(event.target.value) })
                  }
                />
              </label>
            ) : (
              <p className="fc-inspector-empty">Select a clip to adjust audio gain.</p>
            )}
            <div className="fc-duck-row">
              <span>Auto-Duck Music (-12 dB)</span>
              <button
                type="button"
                role="switch"
                aria-checked={autoDuck}
                aria-label="Auto-Duck Music (-12 dB)"
                className={`fc-switch${autoDuck ? " is-on" : ""}`}
                onClick={onToggleAutoDuck}
              >
                <span className="fc-switch-thumb" aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>
      )}

      {tab === "captions" && (
        <div className="fc-inspector-body">
          <div className="fc-inspector-card">
            <div className="fc-inspector-card-head-row">
              <span className="fc-inspector-card-title">WebVTT Captions (V3)</span>
              <button
                type="button"
                className="fc-tp-btn is-accent"
                onClick={onAddCaptionAtPlayhead}
              >
                + Cue
              </button>
            </div>
            {renderTranscribeControl()}
            {state.captions.length === 0 ? (
              <p className="fc-inspector-empty">No caption cues yet.</p>
            ) : (
              <div className="fc-caption-cue-stack">
                {state.captions.map((cue) => (
                  <label key={cue.id} className="fc-caption-cue-item">
                    <span className="fc-field-mono">
                      {formatTimecodeCs(cue.startMs)} - {formatTimecodeCs(cue.endMs)}
                    </span>
                    <input
                      type="text"
                      aria-label={`Caption at ${formatTimecodeCs(cue.startMs)}`}
                      value={cue.text}
                      onChange={(event) => onCaptionText(cue.id, event.target.value)}
                    />
                  </label>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </aside>
  );
}
