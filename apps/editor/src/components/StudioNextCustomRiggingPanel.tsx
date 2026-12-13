/**
 * StudioNextCustomRiggingPanel.tsx: Custom character rigging surface for
 * studio-next (issue #532), gated behind `filmcraft-custom-rigging` (default: off).
 */
import { useState } from "react";
import { BONES } from "@finch-studio/characters";
import {
  PIN_IDS,
  PIN_LABELS,
  adjustPin,
  bindPartToJoint,
  createRiggingStateFromBounds,
  createRiggingStateFromSvgTemplate,
  emitRiggedCharacterPayload,
  resetPose,
  saveStudioNextCustomCharacter,
  setJointPoseRotation,
  type RiggedCharacterClipPayload,
  type StudioNextRiggingState,
} from "../studio-next/customRigging";

export interface StudioNextCustomRiggingPanelProps {
  onEmitClip?: (payload: RiggedCharacterClipPayload, name: string) => void;
  onClose?: () => void;
}

export function StudioNextCustomRiggingPanel({
  onEmitClip,
  onClose,
}: StudioNextCustomRiggingPanelProps) {
  const [rigState, setRigState] = useState<StudioNextRiggingState>(() =>
    createRiggingStateFromBounds({
      defId: `custom-${Date.now()}`,
      name: "Custom Character",
      sourceItemId: "user-upload-1",
      bounds: { width: 200, height: 400 },
    }),
  );
  const [svgError, setSvgError] = useState<string | null>(null);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);

  const handleSvgUpload = async (file: File) => {
    const text = await file.text();
    const res = createRiggingStateFromSvgTemplate({
      defId: rigState.defId,
      name: file.name.replace(/\.svg$/i, "") || rigState.name,
      sourceItemId: file.name,
      svgText: text,
    });
    if (!res.state) {
      setSvgError(`Missing SVG template groups: ${res.match.missing.join(", ")}`);
      return;
    }
    setSvgError(null);
    setRigState(res.state);
  };

  const partNames =
    rigState.rig.parts && rigState.rig.parts.length > 0
      ? rigState.rig.parts.map((p) => p.slot)
      : ["body"];

  return (
    <div
      data-testid="studio-next-custom-rigging-panel"
      style={{
        background: "var(--bg-elevated, #181a20)",
        border: "1px solid var(--border, #2a2d37)",
        borderRadius: 8,
        padding: 12,
        color: "var(--text, #f4f5f7)",
        display: "flex",
        flexDirection: "column",
        gap: 10,
        fontSize: 12,
      }}
    >
      <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center" }}>
        <strong>Custom Character Rigging</strong>
        {onClose && (
          <button
            type="button"
            onClick={onClose}
            style={{
              background: "transparent",
              border: "1px solid var(--border, #2a2d37)",
              color: "var(--text-muted, #9aa0ab)",
              borderRadius: 4,
              padding: "2px 8px",
              cursor: "pointer",
            }}
          >
            Close
          </button>
        )}
      </div>

      <label style={{ display: "flex", flexDirection: "column", gap: 4 }}>
        <span>Named-layer SVG Template (auto-rigs with 0 pins)</span>
        <input
          type="file"
          accept=".svg,image/svg+xml"
          onChange={(e) => {
            const file = e.target.files?.[0];
            if (file) void handleSvgUpload(file);
          }}
        />
      </label>
      {svgError && (
        <div role="alert" style={{ color: "var(--danger, #e5534b)" }}>
          {svgError}
        </div>
      )}

      <div>
        <div style={{ marginBottom: 4, color: "var(--text-muted, #9aa0ab)" }}>
          Joint Pins ({PIN_IDS.length})
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, maxHeight: 120, overflowY: "auto" }}>
          {PIN_IDS.slice(0, 6).map((pinId) => {
            const pt = rigState.rig.pins[pinId];
            return (
              <label key={pinId} style={{ display: "flex", alignItems: "center", gap: 4 }}>
                <span style={{ minWidth: 72 }}>{PIN_LABELS[pinId]}</span>
                <input
                  type="number"
                  step="0.02"
                  min={0}
                  max={1}
                  value={Number(pt.x.toFixed(2))}
                  onChange={(e) =>
                    setRigState((s) => adjustPin(s, pinId, { x: Number(e.target.value), y: pt.y }))
                  }
                  style={{ width: 52 }}
                />
              </label>
            );
          })}
        </div>
      </div>

      <div>
        <div style={{ marginBottom: 4, color: "var(--text-muted, #9aa0ab)" }}>
          Part-to-Joint Binding
        </div>
        <div style={{ display: "flex", flexDirection: "column", gap: 4, maxHeight: 100, overflowY: "auto" }}>
          {partNames.map((partName) => (
            <label key={partName} style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
              <span>{partName}</span>
              <select
                value={rigState.partJoints[partName] ?? ""}
                onChange={(e) =>
                  setRigState((s) =>
                    bindPartToJoint(s, partName, e.target.value || undefined),
                  )
                }
              >
                <option value="">Unbound</option>
                {BONES.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.id}
                  </option>
                ))}
              </select>
            </label>
          ))}
        </div>
      </div>

      <div>
        <div style={{ display: "flex", justifyContent: "space-between", marginBottom: 4 }}>
          <span style={{ color: "var(--text-muted, #9aa0ab)" }}>Pose (degrees from rest)</span>
          <button type="button" onClick={() => setRigState((s) => resetPose(s))}>
            Reset Pose
          </button>
        </div>
        <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 6, maxHeight: 100, overflowY: "auto" }}>
          {BONES.slice(0, 6).map((b) => (
            <label key={b.id} style={{ display: "flex", alignItems: "center", gap: 4 }}>
              <span style={{ minWidth: 68 }}>{b.id}</span>
              <input
                type="number"
                step={5}
                min={-180}
                max={180}
                value={rigState.pose[b.id] ?? 0}
                onChange={(e) =>
                  setRigState((s) => setJointPoseRotation(s, b.id, Number(e.target.value)))
                }
                style={{ width: 52 }}
              />
            </label>
          ))}
        </div>
      </div>

      <div style={{ display: "flex", gap: 8 }}>
        <button
          type="button"
          onClick={() => {
            const ok = saveStudioNextCustomCharacter(rigState);
            setSavedNotice(ok ? "Saved to library" : "Save failed");
          }}
        >
          Save to Library
        </button>
        {onEmitClip && (
          <button
            type="button"
            onClick={() => {
              const payload = emitRiggedCharacterPayload(rigState);
              onEmitClip(payload, rigState.name);
            }}
          >
            Place Rigged Character Clip
          </button>
        )}
      </div>
      {savedNotice && <div style={{ color: "var(--accent, #4f8cff)" }}>{savedNotice}</div>}
    </div>
  );
}
