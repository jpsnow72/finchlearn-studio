/**
 * PropsPanel — inspector for the selected scene object.
 *
 * Character: animation, facing, colors, waypoints (curve/speed), speech lines.
 * Text: content. Shape: fill. All: name, position/size.
 */
import {
  CAMERA_PRESET_LABELS,
  NEUTRAL_CAMERA_FRAME,
  type CameraPreset,
  type SceneCamera,
} from "@finch-studio/schema";
import { useEffect, useState } from "react";
import {
  PEEP_CATALOG,
  peepAtomLabel,
  peepDefOfObject,
  randomizePeepDef,
  withPeepDef,
  type PeepDef,
} from "../peeps";
import type {
  AnimationPreset,
  AnimationPresetName,
  CharacterAnimationName,
  CharacterFacing,
  CharacterObject,
  CharacterSpeech,
  CourseObject,
  ChartObject,
  ImageObject,
  KenBurnsFrame,
  LottieObject,
} from "@finch-studio/core";
import { ANIMATION_PRESETS, DEFAULT_KEN_BURNS, presetDefaults } from "@finch-studio/core";
import {
  applyKenBurns,
  applyKineticText,
  clearKenBurns,
  clearKineticText,
  getMotionMeta,
  isKineticPresetName,
  isMotionGraphicMeta,
  motionGraphicGroupOf,
  newVideoId,
  rebuildMotionGraphic,
  type KineticPresetName,
  type MotionGraphicMeta,
  type MotionGraphicParams,
} from "@finch-studio/animation";
import { useStudioStore, useCurrentScene, useSelectedObject } from "../store";
import {
  ACTION_CATALOGUE,
  ANIMAL_EXPRESSION_NAMES,
  groupedActionCatalogue,
  INTERACTIONS,
  INTERACTION_NAMES,
  isInteractionRoleAction,
  type AnimalExpressionName,
} from "@finch-studio/characters";
import { animalExpressionOfObject, bodyPlanOfObject } from "../customCharacters";
import {
  NEUTRAL_COLOR_CORRECTION,
  computeAutoFixForObject,
  getObjectColorCorrection,
  isColorCorrectableObject,
  isNeutralColorCorrection,
  type ColorCorrection,
} from "../colorCorrection";
import { drawOnForObject, whiteboardForScene } from "../drawOn";
import {
  MOTION_EASINGS,
  objectMotionFor,
  upsertStartEndTrack,
  withObjectMotion,
  type ObjectMotion,
} from "../objectMotion";
import { chartDataOf } from "../chart";
import type { WhiteboardHandStyle } from "@finch-studio/motion";
import type { LottieColorSlot } from "../lottie/lottieCore";
import {
  getCachedLottieAnimation,
  lottieSlotsForObject,
  preloadLottieAnimation,
} from "../lottie/lottieObject";
import { buildFinchPhotoUrl } from "../finchPhotoLink";

let speechCounter = 0;

function serializeChartCsv(
  labels: string[],
  datasets: { label: string; values: number[] }[],
): string {
  const activeDatasets =
    datasets.length > 0
      ? datasets
      : [{ label: "Value", values: labels.map(() => 0) }];
  const header = ["Label", ...activeDatasets.map((d) => d.label || "Value")].join(",");
  const rows = labels.map((label, i) =>
    [label, ...activeDatasets.map((d) => String(d.values[i] ?? 0))].join(","),
  );
  return [header, ...rows].join("\n");
}

function ChartEditor({
  object,
  onChange,
}: {
  object: ChartObject;
  onChange: (chart: NonNullable<ChartObject["chart"]>) => void;
}) {
  const chart = object.chart;
  const data = chartDataOf(object);
  const primaryValues = data.datasets[0]?.values ?? [];

  const updateRow = (rowIndex: number, nextLabel: string, nextValue: number) => {
    const nextLabels = data.labels.map((l, i) => (i === rowIndex ? nextLabel : l));
    const nextDatasets = (
      data.datasets.length > 0
        ? data.datasets
        : [{ label: "Value", values: data.labels.map(() => 0) }]
    ).map((ds, dsIndex) =>
      dsIndex === 0
        ? {
            ...ds,
            values: nextLabels.map((_, i) => (i === rowIndex ? nextValue : (ds.values[i] ?? 0))),
          }
        : ds,
    );
    onChange({
      ...(chart ?? { chartType: "bar" }),
      csv: serializeChartCsv(nextLabels, nextDatasets),
    });
  };

  return (
    <>
      <label className="field">
        <span>Chart type</span>
        <select
          value={chart?.chartType ?? "bar"}
          onChange={(e) =>
            onChange({
              ...(chart ?? { chartType: "bar" }),
              chartType: e.target.value as "bar" | "line" | "pie",
            })
          }
        >
          <option value="bar">Bar</option>
          <option value="line">Line</option>
          <option value="pie">Pie</option>
        </select>
      </label>
      {data.labels.length > 0 && (
        <>
          <div className="sub-title">Rows</div>
          {data.labels.map((label, i) => {
            const val = primaryValues[i] ?? 0;
            return (
              <div key={`${object.id}-row-${i}`} className="field-row">
                <label className="field">
                  <span>Label</span>
                  <input
                    type="text"
                    key={`${object.id}-label-${i}-${label}`}
                    defaultValue={label}
                    onBlur={(e) => {
                      const trimmed = e.target.value.trim();
                      if (trimmed !== label) {
                        updateRow(i, trimmed || label, val);
                      }
                    }}
                  />
                </label>
                <label className="field">
                  <span>Value</span>
                  <input
                    type="number"
                    key={`${object.id}-value-${i}-${val}`}
                    defaultValue={val}
                    onBlur={(e) => {
                      const parsed = Number(e.target.value);
                      const nextVal = Number.isFinite(parsed) ? parsed : 0;
                      if (nextVal !== val) {
                        updateRow(i, label, nextVal);
                      }
                    }}
                  />
                </label>
              </div>
            );
          })}
        </>
      )}
      <label className="field">
        <span>Paste data table</span>
        <textarea
          key={`${object.id}-${chart?.csv ?? ""}`}
          defaultValue={chart?.csv ?? ""}
          rows={7}
          onPaste={(e) => {
            // Commit a one-shot paste immediately (issue #116): the chart
            // updates from the pasted table without waiting for blur, so a
            // pasted table can never sit uncommitted behind the no-data
            // placeholder. Deferred read: the browser inserts the pasted
            // text after the paste event, so read the field in a timer.
            const field = e.currentTarget;
            setTimeout(() => {
              onChange({
                ...(chart ?? { chartType: "bar" }),
                csv: field.value,
              });
            }, 0);
          }}
          onBlur={(e) =>
            onChange({
              ...(chart ?? { chartType: "bar" }),
              csv: e.target.value,
            })
          }
        />
      </label>
      <p className="muted">Use labels in the first column and values in the remaining columns.</p>
    </>
  );
}

export function PropsPanel({
  pathEdit,
  setPathEdit,
}: {
  pathEdit: boolean;
  setPathEdit: (v: boolean) => void;
}) {
  const obj = useSelectedObject();
  const scene = useCurrentScene();
  const updateObject = useStudioStore((s) => s.updateObject);
  const setObjectPresets = useStudioStore((s) => s.setObjectPresets);
  const setScenePresets = useStudioStore((s) => s.setScenePresets);
  const setObjectDrawOn = useStudioStore((s) => s.setObjectDrawOn);
  const setSceneWhiteboard = useStudioStore((s) => s.setSceneWhiteboard);
  const setSceneCamera = useStudioStore((s) => s.setSceneCamera);
  const setSceneDepthScaling = useStudioStore((s) => s.setSceneDepthScaling);
  const removeObject = useStudioStore((s) => s.removeObject);
  const setCharAnimation = useStudioStore((s) => s.setCharAnimation);
  const setAnimalExpression = useStudioStore((s) => s.setAnimalExpression);
  const setCharFacing = useStudioStore((s) => s.setCharFacing);
  const applyInteraction = useStudioStore((s) => s.applyInteraction);
  const setCharColors = useStudioStore((s) => s.setCharColors);
  const updateWaypoint = useStudioStore((s) => s.updateWaypoint);
  const removeWaypoint = useStudioStore((s) => s.removeWaypoint);
  const addSpeech = useStudioStore((s) => s.addSpeech);
  const updateSpeech = useStudioStore((s) => s.updateSpeech);
  const removeSpeech = useStudioStore((s) => s.removeSpeech);

  const presets = obj
    ? obj.animations?.presets ?? []
    : scene?.animations?.presets ?? [];
  const updatePresets = (next: AnimationPreset[]) => {
    if (obj) setObjectPresets(obj.id, next);
    else if (scene) setScenePresets(scene.id, next);
  };
  const effectsPanel = (
    <div className="panel effects-panel">
      <div className="panel-title">Effects</div>
      <p className="muted">{obj ? "Object effects" : "Scene effects"}</p>
      <EffectsEditor presets={presets} onChange={updatePresets} />
    </div>
  );

  if (!obj) {
    const sceneWhiteboard = scene ? whiteboardForScene(scene) : undefined;
    return (
      <>
        {effectsPanel}
        <div className="panel props-panel">
          <div className="panel-title">Properties</div>
          <p className="muted">Select an object on the stage.</p>
          {scene && (
            <>
              <div className="sub-title">Whiteboard scene</div>
              <label className="chk">
                <input
                  type="checkbox"
                  checked={sceneWhiteboard !== undefined}
                  onChange={(e) =>
                    setSceneWhiteboard(
                      scene.id,
                      e.target.checked
                        ? { surface: scene.background ?? "#ffffff" }
                        : undefined,
                    )
                  }
                />
                Whiteboard style for this scene
              </label>
              {sceneWhiteboard !== undefined && (
                <label className="field">
                  <span>Board surface</span>
                  <input
                    type="color"
                    value={
                      /^#[0-9a-fA-F]{6}$/.test(sceneWhiteboard.surface ?? "")
                        ? (sceneWhiteboard.surface as string)
                        : "#ffffff"
                    }
                    onChange={(e) =>
                      setSceneWhiteboard(scene.id, { surface: e.target.value })
                    }
                  />
                </label>
              )}
              <p className="muted">
                Objects with draw-on enabled draw themselves in, in scene order.
              </p>
            </>
          )}
        </div>
        <div className="panel props-panel">
          <div className="panel-title">Camera</div>
          {(() => {
            const sceneId = scene!.id;
            const cam = (scene as { camera?: SceneCamera }).camera ?? { preset: "none" as CameraPreset };
            const start = cam.startFrame ?? NEUTRAL_CAMERA_FRAME;
            const end = cam.endFrame ?? NEUTRAL_CAMERA_FRAME;
            return (
              <>
                <label className="field">
                  <span>Movement</span>
                  <select
                    aria-label="Camera preset"
                    value={cam.preset}
                    onChange={(e) => {
                      const preset = e.target.value as CameraPreset;
                      if (preset === "none") {
                        setSceneCamera(sceneId, undefined);
                      } else if (preset === "custom") {
                        setSceneCamera(sceneId, {
                          preset: "custom",
                          startFrame: cam.startFrame ?? { ...NEUTRAL_CAMERA_FRAME },
                          endFrame: cam.endFrame ?? { x: 0, y: 0, zoom: 1.2 },
                        });
                      } else {
                        setSceneCamera(sceneId, { preset });
                      }
                    }}
                  >
                    {(Object.keys(CAMERA_PRESET_LABELS) as CameraPreset[]).map((p) => (
                      <option key={p} value={p}>
                        {CAMERA_PRESET_LABELS[p]}
                      </option>
                    ))}
                  </select>
                </label>
                {cam.preset === "custom" && (
                  <>
                    <div className="panel-subtitle">Start frame</div>
                    <div className="field-row">
                      <label className="field">
                        <span>X</span>
                        <input
                          type="number"
                          aria-label="Camera start X"
                          value={start.x}
                          onChange={(e) =>
                            setSceneCamera(sceneId, {
                              ...cam,
                              startFrame: { ...start, x: Number(e.target.value) || 0 },
                            })
                          }
                        />
                      </label>
                      <label className="field">
                        <span>Y</span>
                        <input
                          type="number"
                          aria-label="Camera start Y"
                          value={start.y}
                          onChange={(e) =>
                            setSceneCamera(sceneId, {
                              ...cam,
                              startFrame: { ...start, y: Number(e.target.value) || 0 },
                            })
                          }
                        />
                      </label>
                      <label className="field">
                        <span>Zoom</span>
                        <input
                          type="number"
                          step={0.05}
                          min={0.25}
                          max={4}
                          aria-label="Camera start zoom"
                          value={start.zoom}
                          onChange={(e) =>
                            setSceneCamera(sceneId, {
                              ...cam,
                              startFrame: { ...start, zoom: Number(e.target.value) || 1 },
                            })
                          }
                        />
                      </label>
                    </div>
                    <div className="panel-subtitle">End frame</div>
                    <div className="field-row">
                      <label className="field">
                        <span>X</span>
                        <input
                          type="number"
                          aria-label="Camera end X"
                          value={end.x}
                          onChange={(e) =>
                            setSceneCamera(sceneId, {
                              ...cam,
                              endFrame: { ...end, x: Number(e.target.value) || 0 },
                            })
                          }
                        />
                      </label>
                      <label className="field">
                        <span>Y</span>
                        <input
                          type="number"
                          aria-label="Camera end Y"
                          value={end.y}
                          onChange={(e) =>
                            setSceneCamera(sceneId, {
                              ...cam,
                              endFrame: { ...end, y: Number(e.target.value) || 0 },
                            })
                          }
                        />
                      </label>
                      <label className="field">
                        <span>Zoom</span>
                        <input
                          type="number"
                          step={0.05}
                          min={0.25}
                          max={4}
                          aria-label="Camera end zoom"
                          value={end.zoom}
                          onChange={(e) =>
                            setSceneCamera(sceneId, {
                              ...cam,
                              endFrame: { ...end, zoom: Number(e.target.value) || 1 },
                            })
                          }
                        />
                      </label>
                    </div>
                  </>
                )}
              </>
            );
          })()}
        </div>
        <div className="panel props-panel">
          <div className="panel-title">Staging</div>
          <label className="field-check">
            <input
              type="checkbox"
              aria-label="Depth scaling"
              checked={Boolean((scene as { depthScaling?: boolean }).depthScaling)}
              onChange={(e) => setSceneDepthScaling(scene!.id, e.target.checked)}
            />
            <span>Depth scaling</span>
          </label>
          <p className="muted">
            Scales characters and objects by vertical position on the background plane.
          </p>
        </div>
      </>
    );
  }

  const pos = obj.position ?? {};
  const isChar = obj.type === "character";
  const char = isChar ? (obj as CharacterObject) : null;
  const colors = char?.colors ?? {};
  const peepDef = peepDefOfObject(obj);

  const updatePeep = (next: PeepDef) => {
    const updated = withPeepDef(obj, next);
    updateObject(obj.id, { extensions: updated.extensions } as never);
  };

  const setPos = (patch: { x?: number; y?: number; w?: number; h?: number }) =>
    updateObject(obj.id, { position: { ...pos, ...patch } } as never);

  return (
    <>
      {effectsPanel}
      <div className="panel props-panel">
      <div className="panel-title">Properties</div>
      <label className="field">
        <span>Name</span>
        <input
          defaultValue={obj.name ?? ""}
          key={obj.name}
          onBlur={(e) => updateObject(obj.id, { name: e.target.value } as never)}
        />
      </label>
      <div className="pos-grid">
        {(["x", "y", "w", "h"] as const).map((k) => (
          <label key={k} className="field">
            <span>{k.toUpperCase()}</span>
            <input
              type="number"
              defaultValue={pos[k] ?? 0}
              key={`${obj.id}-${k}-${pos[k]}`}
              onBlur={(e) => {
                const v = parseFloat(e.target.value);
                if (!Number.isNaN(v)) setPos({ [k]: v });
              }}
            />
          </label>
        ))}
      </div>

      {obj.type === "image" && (
        <div className="finchphoto-entry">
          <p>
            <a
              className="finchphoto-link"
              href={buildFinchPhotoUrl({
                studioOrigin: typeof window !== "undefined" ? window.location.origin : "",
                assetName: obj.name,
                resource: (obj as ImageObject).resource,
              })}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`Edit in FinchPhoto: ${obj.name ?? "image"} (opens FinchLearn in a new tab)`}
            >
              Edit in FinchPhoto
            </a>
          </p>
          <p className="muted">
            FinchPhoto opens in FinchLearn in a new tab. FinchLearn does not
            load Studio images from this link yet, so pick or upload the image
            there. Position, Draw On, Colour, and Ken Burns stay here.
          </p>
        </div>
      )}

      {obj.type === "chart" && (
        <ChartEditor object={obj as ChartObject} onChange={(chart) => updateObject(obj.id, { chart } as never)} />
      )}

      {(obj.type === "shape" || obj.type === "text" || obj.type === "image") && (
        <DrawOnEditor
          treatment={drawOnForObject(obj)}
          onChange={(treatment) => setObjectDrawOn(obj.id, treatment)}
        />
      )}

      <ObjectMotionEditor
        obj={obj}
        pathEdit={pathEdit}
        setPathEdit={setPathEdit}
        onChange={(motion) => {
          const updated = withObjectMotion(obj, motion);
          updateObject(obj.id, {
            extensions: (updated as { extensions?: Record<string, unknown> }).extensions,
          } as never);
        }}
      />

      {peepDef && (
        <div className="peep-props" style={{ display: "flex", flexDirection: "column", gap: 8, marginTop: 8 }}>
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between" }}>
            <span style={{ fontWeight: 600, fontSize: 12 }}>Open Peep</span>
            <button
              type="button"
              className="btn-secondary"
              onClick={() => updatePeep(randomizePeepDef(peepDef))}
            >
              Randomize
            </button>
          </div>
          <label className="field">
            <span>Pose</span>
            <select
              value={peepDef.pose}
              onChange={(e) => updatePeep({ ...peepDef, pose: e.target.value })}
            >
              <optgroup label="Standing">
                {PEEP_CATALOG.standingPoses.map((id) => (
                  <option key={id} value={id}>{peepAtomLabel(id)}</option>
                ))}
              </optgroup>
              <optgroup label="Sitting">
                {PEEP_CATALOG.sittingPoses.map((id) => (
                  <option key={id} value={id}>{peepAtomLabel(id)}</option>
                ))}
              </optgroup>
            </select>
          </label>
          <label className="field">
            <span>Head</span>
            <select
              value={peepDef.head}
              onChange={(e) => updatePeep({ ...peepDef, head: e.target.value })}
            >
              {PEEP_CATALOG.heads.map((id) => (
                <option key={id} value={id}>{peepAtomLabel(id)}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Face</span>
            <select
              value={peepDef.face}
              onChange={(e) => updatePeep({ ...peepDef, face: e.target.value })}
            >
              {PEEP_CATALOG.faces.map((id) => (
                <option key={id} value={id}>{peepAtomLabel(id)}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Facial Hair</span>
            <select
              value={peepDef.facialHair}
              onChange={(e) => updatePeep({ ...peepDef, facialHair: e.target.value })}
            >
              {PEEP_CATALOG.facialHair.map((id) => (
                <option key={id} value={id}>{peepAtomLabel(id)}</option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>Accessory</span>
            <select
              value={peepDef.accessory}
              onChange={(e) => updatePeep({ ...peepDef, accessory: e.target.value })}
            >
              {PEEP_CATALOG.accessories.map((id) => (
                <option key={id} value={id}>{peepAtomLabel(id)}</option>
              ))}
            </select>
          </label>
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr 1fr", gap: 6 }}>
            <label className="field">
              <span>Skin</span>
              <input
                type="color"
                value={peepDef.colors.skin}
                onChange={(e) =>
                  updatePeep({ ...peepDef, colors: { ...peepDef.colors, skin: e.target.value } })
                }
              />
            </label>
            <label className="field">
              <span>Clothing</span>
              <input
                type="color"
                value={peepDef.colors.clothing}
                onChange={(e) =>
                  updatePeep({ ...peepDef, colors: { ...peepDef.colors, clothing: e.target.value } })
                }
              />
            </label>
            <label className="field">
              <span>Ink</span>
              <input
                type="color"
                value={peepDef.colors.ink}
                onChange={(e) =>
                  updatePeep({ ...peepDef, colors: { ...peepDef.colors, ink: e.target.value } })
                }
              />
            </label>
          </div>
        </div>
      )}

      {char && (() => {
        const bodyPlan = bodyPlanOfObject(char);
        const isQuadruped = bodyPlan === "quadruped";
        return (
        <>
          <label className="field">
            <span>Animation</span>
            <select
              value={char.characterAnimation ?? "idle"}
              onChange={(e) =>
                setCharAnimation(obj.id, e.target.value as CharacterAnimationName)
              }
            >
              {!isQuadruped && isInteractionRoleAction(char.characterAnimation) && (
                <option value={char.characterAnimation} disabled>
                  {ACTION_CATALOGUE.find((e) => e.name === char.characterAnimation)?.label ??
                    char.characterAnimation}{" "}
                  (two characters)
                </option>
              )}
              {groupedActionCatalogue(bodyPlan)
                .filter((g) => g.group !== "two-characters")
                .map((g) => (
                  <optgroup key={g.group} label={g.label}>
                    {g.entries.map((a) => (
                      <option key={a.name} value={a.name} title={a.hint}>
                        {a.label}
                        {a.loops ? " (loops)" : ""}
                      </option>
                    ))}
                  </optgroup>
                ))}
            </select>
          </label>
          {isQuadruped && (
            <>
              <label className="field">
                <span>Expression</span>
                <select
                  value={animalExpressionOfObject(char)}
                  onChange={(e) =>
                    setAnimalExpression(obj.id, e.target.value as AnimalExpressionName)
                  }
                >
                  {ANIMAL_EXPRESSION_NAMES.map((expr) => (
                    <option key={expr} value={expr}>
                      {expr.charAt(0).toUpperCase() + expr.slice(1)}
                    </option>
                  ))}
                </select>
              </label>
              <p className="muted small">
                Animal characters express dialogue with ear, tail, and eye acting (no lip sync).
              </p>
            </>
          )}
          <div className="field">
            <span>Facing</span>
            <div className="seg">
              {(["left", "right"] as CharacterFacing[]).map((f) => (
                <button
                  key={f}
                  type="button"
                  className={(char.facing ?? "right") === f ? "active" : ""}
                  onClick={() => setCharFacing(obj.id, f)}
                >
                  {f === "left" ? "◀" : "▶"}
                </button>
              ))}
            </div>
          </div>
          {!isQuadruped && (scene?.objects ?? []).some(
            (o) => o.type === "character" && o.id !== obj.id && bodyPlanOfObject(o) === "humanoid",
          ) && (
            <div className="field">
              <span>Two characters</span>
              {INTERACTION_NAMES.map((name) => (
                <div key={name} className="seg">
                  {INTERACTIONS[name].orientations.map((o) => (
                    <button
                      key={o.id}
                      type="button"
                      onClick={() => applyInteraction(obj.id, name, o.id)}
                    >
                      {INTERACTIONS[name].label}: {o.label.toLowerCase()}
                    </button>
                  ))}
                </div>
              ))}
              <p className="muted small">
                Applies the interaction to this character and the nearest
                other character in the scene, moving the partner into place.
              </p>
            </div>
          )}
          {!isQuadruped && (
            <div className="field-row">
              {(
                [
                  ["Skin", "skin", "#f1c27d"],
                  ["Hair", "hair", "#3b2a20"],
                  ["Shirt", "shirt", "#2b6cb0"],
                  ["Pants", "pants", "#2d3748"],
                ] as const
              ).map(([label, key, fallback]) => (
                <label key={key} className="color-field">
                  <span>{label}</span>
                  <input
                    type="color"
                    value={/^#[0-9a-fA-F]{6}$/.test(colors[key] ?? "") ? (colors[key] as string) : fallback}
                    onChange={(e) => setCharColors(obj.id, { [key]: e.target.value })}
                  />
                </label>
              ))}
            </div>
          )}

          <div className="sub-title">Movement path</div>
          <button
            type="button"
            className={pathEdit ? "active" : ""}
            onClick={() => setPathEdit(!pathEdit)}
          >
            {pathEdit ? "📍 Path mode: ON — click stage" : "📍 Edit path on stage"}
          </button>
          {(char.path ?? []).map((w, i) => (
            <div key={i} className="wp-row">
              <span className="wp-num">{i + 1}</span>
              <label>X<input type="number" defaultValue={w.x} key={`x${i}${w.x}`}
                onBlur={(e) => { const v = parseFloat(e.target.value); if (!Number.isNaN(v)) updateWaypoint(obj.id, i, { x: v }); }} /></label>
              <label>Y<input type="number" defaultValue={w.y} key={`y${i}${w.y}`}
                onBlur={(e) => { const v = parseFloat(e.target.value); if (!Number.isNaN(v)) updateWaypoint(obj.id, i, { y: v }); }} /></label>
              <label>T<input type="number" defaultValue={w.t} key={`t${i}${w.t}`} min={0}
                onBlur={(e) => { const v = parseFloat(e.target.value); if (!Number.isNaN(v)) updateWaypoint(obj.id, i, { t: v }); }} /></label>
              <label className="chk">
                <input type="checkbox" checked={w.curve === "smooth"}
                  onChange={(e) => updateWaypoint(obj.id, i, { curve: e.target.checked ? "smooth" : "linear" })} />
                Smooth
              </label>
              <label>Speed×<input type="number" defaultValue={w.speed ?? 1} key={`s${i}${w.speed}`} min={0.1} step={0.1}
                onBlur={(e) => { const v = parseFloat(e.target.value); if (!Number.isNaN(v) && v > 0) updateWaypoint(obj.id, i, { speed: v }); }} /></label>
              <button type="button" onClick={() => removeWaypoint(obj.id, i)} aria-label="Remove waypoint">✕</button>
            </div>
          ))}

          <div className="sub-title">Dialogue</div>
          {(char.speech ?? []).map((s) => (
            <SpeechRow
              key={s.id}
              line={s}
              onUpdate={(patch) => updateSpeech(obj.id, s.id, patch)}
              onRemove={() => removeSpeech(obj.id, s.id)}
            />
          ))}
          <button
            type="button"
            onClick={() => {
              speechCounter += 1;
              addSpeech(obj.id, {
                id: `line-${Date.now().toString(36)}-${speechCounter}`,
                text: "Hello!",
                start: 0,
                duration: 2500,
              });
            }}
          >
            + Add line
          </button>
        </>
        );
      })()}

      {obj.type === "text" && (
        <>
          <label className="field">
            <span>Content</span>
            <textarea
              rows={4}
              defaultValue={(obj as { content?: string }).content ?? ""}
              key={obj.id}
              onBlur={(e) => updateObject(obj.id, { content: e.target.value } as never)}
            />
          </label>
          <div className="panel-subtitle">Brand styling</div>
          <label className="field">
            <span>Style preset</span>
            <select
              aria-label="Text brand preset"
              value={String((obj as { style?: { brandPreset?: string } }).style?.brandPreset ?? "body")}
              onChange={(e) => {
                const preset = e.target.value;
                const presets: Record<string, { fontSize: number; fontWeight: string; color: string }> = {
                  heading: { fontSize: 48, fontWeight: "700", color: "#111827" },
                  subheading: { fontSize: 32, fontWeight: "600", color: "#1f2937" },
                  body: { fontSize: 22, fontWeight: "400", color: "#111827" },
                  caption: { fontSize: 16, fontWeight: "400", color: "#4b5563" },
                  callout: { fontSize: 28, fontWeight: "700", color: "#2563eb" },
                };
                const chosen = presets[preset] ?? presets.body;
                const curStyle = (obj as { style?: Record<string, unknown> }).style ?? {};
                updateObject(obj.id, {
                  style: { ...curStyle, ...chosen, brandPreset: preset },
                } as never);
              }}
            >
              <option value="heading">Heading</option>
              <option value="subheading">Subheading</option>
              <option value="body">Body</option>
              <option value="caption">Caption</option>
              <option value="callout">Callout</option>
            </select>
          </label>
          <div className="field-row">
            <label className="field">
              <span>Size</span>
              <input
                type="number"
                min={10}
                max={160}
                aria-label="Text font size"
                value={Number((obj as { style?: { fontSize?: number } }).style?.fontSize ?? 22)}
                onChange={(e) => {
                  const curStyle = (obj as { style?: Record<string, unknown> }).style ?? {};
                  updateObject(obj.id, {
                    style: { ...curStyle, fontSize: Number(e.target.value) || 22 },
                  } as never);
                }}
              />
            </label>
            <label className="field">
              <span>Color</span>
              <input
                type="color"
                aria-label="Text color"
                value={
                  /^#[0-9a-fA-F]{6}$/.test(String((obj as { style?: { color?: string } }).style?.color ?? ""))
                    ? String((obj as { style?: { color?: string } }).style?.color)
                    : "#111827"
                }
                onChange={(e) => {
                  const curStyle = (obj as { style?: Record<string, unknown> }).style ?? {};
                  updateObject(obj.id, {
                    style: { ...curStyle, color: e.target.value },
                  } as never);
                }}
              />
            </label>
          </div>
          <div className="field-row">
            <label className="field">
              <span>Weight</span>
              <select
                aria-label="Text font weight"
                value={String((obj as { style?: { fontWeight?: string } }).style?.fontWeight ?? "400")}
                onChange={(e) => {
                  const curStyle = (obj as { style?: Record<string, unknown> }).style ?? {};
                  updateObject(obj.id, {
                    style: { ...curStyle, fontWeight: e.target.value },
                  } as never);
                }}
              >
                <option value="400">Regular</option>
                <option value="600">Semibold</option>
                <option value="700">Bold</option>
              </select>
            </label>
            <label className="field">
              <span>Align</span>
              <select
                aria-label="Text alignment"
                value={String((obj as { style?: { textAlign?: string } }).style?.textAlign ?? "left")}
                onChange={(e) => {
                  const curStyle = (obj as { style?: Record<string, unknown> }).style ?? {};
                  updateObject(obj.id, {
                    style: { ...curStyle, textAlign: e.target.value },
                  } as never);
                }}
              >
                <option value="left">Left</option>
                <option value="center">Center</option>
                <option value="right">Right</option>
              </select>
            </label>
          </div>
        </>
      )}

      {obj.type === "shape" && (
        <label className="field">
          <span>Fill</span>
          <input
            type="color"
            value={/^#[0-9a-fA-F]{6}$/.test(String((obj as { fill?: string }).fill ?? "")) ? (obj as { fill: string }).fill : "#3b82f6"}
            onChange={(e) => updateObject(obj.id, { fill: e.target.value } as never)}
          />
        </label>
      )}

      {isColorCorrectableObject(obj) && (
        <ColorCorrectionSection
          key={`${obj.id}-${JSON.stringify(getObjectColorCorrection(obj))}`}
          object={obj}
        />
      )}
      <MotionSections obj={obj} sceneObjects={scene?.objects ?? []} />
      {obj.type === "lottie" && (
        <LottieInspector
          obj={obj as LottieObject}
          onUpdate={(patch) => updateObject(obj.id, patch as never)}
        />
      )}

      <div className="danger-zone">
        <button type="button" onClick={() => removeObject(obj.id)}>
          Delete object
        </button>
      </div>
      </div>
    </>
  );
}

const COLOR_SLIDERS: {
  key: keyof ColorCorrection;
  label: string;
}[] = [
  { key: "exposure", label: "Exposure" },
  { key: "contrast", label: "Contrast" },
  { key: "temperature", label: "Temperature" },
  { key: "tint", label: "Tint" },
  { key: "saturation", label: "Saturation" },
];

function ColorCorrectionSection({ object }: { object: CourseObject }) {
  const setObjectColorCorrection = useStudioStore(
    (s) => s.setObjectColorCorrection,
  );
  const stored = getObjectColorCorrection(object);
  const [draft, setDraft] = useState<ColorCorrection>(stored);
  const [autoFixing, setAutoFixing] = useState(false);

  const commit = (next: ColorCorrection) => {
    setDraft(next);
    setObjectColorCorrection(object.id, next);
  };

  return (
    <>
      <div className="sub-title">Colour</div>
      <p className="muted">
        Basic correction for this {object.type === "video" ? "footage" : "image"}.
        It is non-destructive and can be undone.
      </p>
      {COLOR_SLIDERS.map(({ key, label }) => (
        <label key={key} className="field">
          <span>
            {label}: {draft[key]}
          </span>
          <input
            type="range"
            min={-100}
            max={100}
            step={1}
            value={draft[key]}
            aria-label={label}
            onChange={(e) =>
              setDraft({ ...draft, [key]: Number(e.target.value) })
            }
            onPointerUp={() => commit(draft)}
            onKeyUp={() => commit(draft)}
            onBlur={() => commit(draft)}
          />
        </label>
      ))}
      <div className="field-row">
        <button
          type="button"
          disabled={autoFixing}
          onClick={() => {
            setAutoFixing(true);
            void computeAutoFixForObject(object)
              .then((next) => commit(next))
              .finally(() => setAutoFixing(false));
          }}
        >
          {autoFixing ? "Fixing..." : "Auto fix"}
        </button>
        <button
          type="button"
          disabled={isNeutralColorCorrection(draft)}
          onClick={() => commit({ ...NEUTRAL_COLOR_CORRECTION })}
        >
          Reset
        </button>
      </div>
      <p className="muted">
        Auto fix reads the image where the browser allows it, and uses a
        gentle preset otherwise. Footage uses the preset until a preview
        frame is available.
      </p>
    </>
  );
}
/**
 * Lottie inspector (issues #97, #100): the animation's shared color
 * slots as color fields (one slot recolors the whole icon), plus loop
 * and speed. Slots come from the pack catalogue for bundled icons and
 * from the loaded animation for imports.
 */
function LottieInspector({
  obj,
  onUpdate,
}: {
  obj: LottieObject;
  onUpdate: (patch: Partial<LottieObject>) => void;
}) {
  const [slots, setSlots] = useState<LottieColorSlot[]>(() => lottieSlotsForObject(obj));
  useEffect(() => {
    const immediate = lottieSlotsForObject(obj);
    if (immediate.length > 0) {
      setSlots(immediate);
      return;
    }
    let live = true;
    preloadLottieAnimation(obj)
      .then((anim) => {
        if (live) setSlots(lottieSlotsForObject(obj, anim));
      })
      .catch(() => {
        if (live) setSlots([]);
      });
    return () => {
      live = false;
    };
  }, [obj.id, obj.packId, obj.resource]);
  const colors = obj.colors ?? {};
  return (
    <>
      <div className="sub-title">Lottie animation</div>
      {slots.length === 0 && (
        <p className="muted">
          {getCachedLottieAnimation(obj)
            ? "This animation has no recolorable color slots."
            : "Loading animation details."}
        </p>
      )}
      <div className="field-row">
        {slots.map((slot) => (
          <label key={slot.id} className="color-field">
            <span>{slot.label}</span>
            <input
              type="color"
              value={
                /^#[0-9a-fA-F]{6}$/.test(colors[slot.id] ?? "")
                  ? (colors[slot.id] as string)
                  : slot.defaultColor
              }
              onChange={(e) =>
                onUpdate({ colors: { ...colors, [slot.id]: e.target.value } })
              }
            />
          </label>
        ))}
      </div>
      <label className="chk">
        <input
          type="checkbox"
          checked={obj.loop !== false}
          onChange={(e) => onUpdate({ loop: e.target.checked })}
        />
        Loop while on stage
      </label>
      <label className="field">
        <span>Speed</span>
        <input
          type="number"
          min={0.1}
          step={0.1}
          defaultValue={obj.speed ?? 1}
          key={`${obj.id}-speed-${obj.speed ?? 1}`}
          onBlur={(e) => {
            const v = parseFloat(e.target.value);
            if (!Number.isNaN(v) && v > 0) onUpdate({ speed: v });
          }}
        />
      </label>
    </>
  );
}

function EffectsEditor({
  presets,
  onChange,
}: {
  presets: AnimationPreset[];
  onChange: (presets: AnimationPreset[]) => void;
}) {
  const [category, setCategory] = useState<"enter" | "exit" | "emphasis" | "motion">("enter");
  const [presetName, setPresetName] = useState<AnimationPresetName>("fadeIn");
  const choices = ANIMATION_PRESETS.filter((preset) => preset.category === category);
  const selectedPreset = choices.some((preset) => preset.name === presetName)
    ? presetName
    : choices[0].name;
  const selectedDefinition = ANIMATION_PRESETS.find(
    (preset) => preset.name === selectedPreset,
  );
  const selectedDefaults = presetDefaults(selectedPreset);

  return (
    <>
      <label className="field">
        <span>Preset type</span>
        <select
          value={category}
          onChange={(e) => setCategory(e.target.value as typeof category)}
        >
          <option value="enter">Enter</option>
          <option value="exit">Exit</option>
          <option value="emphasis">Emphasis</option>
          <option value="motion">Motion</option>
        </select>
      </label>
      {/* Effect choice as visual cards (issue #112), the same card
          language as the course side's G7 panel: square card, effect
          name, selected state. The full shared registry is offered,
          including Float, Baseline Reveal, and Block Reveal. */}
      <div className="effect-cards" role="group" aria-label="Effect">
        {choices.map((preset) => (
          <button
            type="button"
            key={preset.name}
            className={`effect-card${preset.name === selectedPreset ? " selected" : ""}`}
            data-preset={preset.name}
            aria-pressed={preset.name === selectedPreset}
            title={preset.hint}
            onClick={() => setPresetName(preset.name)}
          >
            <span className={`effect-card-thumb thumb-${preset.category}`} aria-hidden="true">
              <span className="effect-card-block" />
            </span>
            <span className="effect-card-name">{preset.label}</span>
          </button>
        ))}
      </div>
      <div className="field-row effect-add-row">
        <button
          type="button"
          onClick={() =>
            onChange([
              ...presets,
              {
                name: selectedPreset,
                start: selectedDefaults.start,
                duration: selectedDefaults.duration,
              },
            ])
          }
        >
          Add preset
        </button>
        <span className="muted">
          {selectedDefinition?.hint} · {selectedDefaults.duration} ms
        </span>
      </div>
      {presets.map((effect, index) => {
        const definition = ANIMATION_PRESETS.find((preset) => preset.name === effect.name);
        const update = (patch: Partial<AnimationPreset>) =>
          onChange(presets.map((item, i) => (i === index ? { ...item, ...patch } : item)));
        return (
          <div className="effect-item" key={`${effect.name}-${index}`}>
            <div className="effect-heading">
              <strong>{definition?.label ?? effect.name}</strong>
              <button
                type="button"
                aria-label={`Remove ${definition?.label ?? effect.name}`}
                onClick={() => onChange(presets.filter((_, i) => i !== index))}
              >
                Remove
              </button>
            </div>
            <div className="effect-options">
              <EffectTiming
                label="Delay"
                value={effect.start ?? 0}
                sliderMin={0}
                sliderMax={5000}
                numericMin={0}
                fieldKey={`${index}-delay`}
                onCommit={(value) => update({ start: value })}
              />
              <EffectTiming
                label="Duration"
                value={effect.duration ?? 600}
                sliderMin={100}
                sliderMax={3000}
                numericMin={1}
                fieldKey={`${index}-duration`}
                onCommit={(value) => update({ duration: value })}
              />
            </div>
          </div>
        );
      })}
    </>
  );
}

/**
 * One effect timing control (issue #112): a slider beside the numeric
 * millisecond input. Slider ranges follow the spec (Delay 0 to 5s,
 * Duration 0.1 to 3s, in 0.1s steps); values are stored in ms, as
 * before. The slider commits as it moves and clamps to its range;
 * the numeric input keeps the panel's blur-commit pattern and may
 * exceed the slider range (a Ken Burns default is 6000ms), in which
 * case the slider rests at its end.
 */
function EffectTiming({
  label,
  value,
  sliderMin,
  sliderMax,
  numericMin,
  fieldKey,
  onCommit,
}: {
  label: string;
  value: number;
  sliderMin: number;
  sliderMax: number;
  numericMin: number;
  fieldKey: string;
  onCommit: (value: number) => void;
}) {
  return (
    <label className="field-inline effect-timing">
      {label}
      <input
        type="range"
        min={sliderMin}
        max={sliderMax}
        step={100}
        value={Math.min(sliderMax, Math.max(sliderMin, value))}
        aria-label={`${label} slider`}
        onChange={(e) => onCommit(Number(e.target.value))}
      />
      <input
        type="number"
        min={numericMin}
        step={50}
        defaultValue={value}
        key={`${fieldKey}-${value}`}
        onBlur={(e) => {
          const next = Number(e.target.value);
          if (Number.isFinite(next)) onCommit(Math.max(numericMin, next));
        }}
      />
      ms
    </label>
  );
}

function DrawOnEditor({
  treatment,
  onChange,
}: {
  treatment: ReturnType<typeof drawOnForObject>;
  onChange: (treatment: ReturnType<typeof drawOnForObject>) => void;
}) {
  const enabled = treatment !== undefined;
  const current = treatment ?? { durationMs: 2000, handStyle: "marker" as WhiteboardHandStyle };
  const update = (patch: Partial<typeof current>) => onChange({ ...current, ...patch });
  return (
    <>
      <div className="sub-title">Whiteboard draw-on</div>
      <label className="chk">
        <input
          type="checkbox"
          checked={enabled}
          onChange={(e) =>
            onChange(e.target.checked ? { durationMs: 2000, handStyle: "marker" } : undefined)
          }
        />
        Draw this object on
      </label>
      {enabled && (
        <>
          <label className="field">
            <span>Hand style</span>
            <select
              value={current.handStyle ?? "marker"}
              onChange={(e) => update({ handStyle: e.target.value as WhiteboardHandStyle })}
            >
              <option value="marker">Marker</option>
              <option value="chalk">Chalk</option>
              <option value="pen">Pen</option>
            </select>
          </label>
          <label className="field-inline">
            Draw duration
            <input
              type="number"
              min={1}
              step={100}
              defaultValue={current.durationMs ?? 2000}
              key={`drawon-duration-${current.durationMs ?? 2000}`}
              onBlur={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value) && value > 0) update({ durationMs: value });
              }}
            />
            ms
          </label>
          <label className="field-inline">
            Hold before erase
            <input
              type="number"
              min={0}
              step={100}
              defaultValue={current.eraseDelayMs ?? 0}
              key={`drawon-hold-${current.eraseDelayMs ?? 0}`}
              onBlur={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value) && value >= 0) update({ eraseDelayMs: value });
              }}
            />
            ms
          </label>
          <label className="field-inline">
            Erase duration
            <input
              type="number"
              min={0}
              step={100}
              defaultValue={current.eraseDurationMs ?? 0}
              key={`drawon-erase-${current.eraseDurationMs ?? 0}`}
              onBlur={(e) => {
                const value = Number(e.target.value);
                if (Number.isFinite(value) && value >= 0) update({ eraseDurationMs: value });
              }}
            />
            ms (0 keeps the object)
          </label>
        </>
      )}
    </>
  );
}

function SpeechRow({
  line,
  onUpdate,
  onRemove,
}: {
  line: CharacterSpeech;
  onUpdate: (p: Partial<CharacterSpeech>) => void;
  onRemove: () => void;
}) {
  const [previewing, setPreviewing] = useState(false);
  return (
    <div className="speech-row">
      <input
        defaultValue={line.text}
        key={line.id + line.text}
        onBlur={(e) => onUpdate({ text: e.target.value })}
        aria-label="Line text"
      />
      <div className="speech-times">
        <label>Start<input type="number" defaultValue={line.start} min={0}
          onBlur={(e) => { const v = parseInt(e.target.value, 10); if (!Number.isNaN(v)) onUpdate({ start: v }); }} /></label>
        <label>Dur<input type="number" defaultValue={line.duration} min={500}
          onBlur={(e) => { const v = parseInt(e.target.value, 10); if (!Number.isNaN(v)) onUpdate({ duration: v }); }} /></label>
        <button
          type="button"
          title="Preview with selected voice"
          disabled={previewing}
          onClick={() => {
            setPreviewing(true);
            // Preview handled by DialoguePanel's provider hookup; dispatch an event.
            window.dispatchEvent(
              new CustomEvent("ocf:preview-line", { detail: line.text }),
            );
            setTimeout(() => setPreviewing(false), 800);
          }}
        >
          🔊
        </button>
        <button type="button" onClick={onRemove} aria-label="Remove line">✕</button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Motion graphics (issues #98 and #99): group parameters, Ken Burns
// framing, and kinetic text, all edited through the toolkit in
// @finch-studio/animation so the inspector and the renderers agree.
// ---------------------------------------------------------------------------

function MotionSections({
  obj,
  sceneObjects,
}: {
  obj: CourseObject;
  sceneObjects: CourseObject[];
}) {
  const meta = getMotionMeta(obj);
  return (
    <>
      {isMotionGraphicMeta(meta) && (
        <MotionGroupSection key={`group-${obj.id}`} obj={obj} meta={meta} sceneObjects={sceneObjects} />
      )}
      {(obj.type === "image" || obj.type === "video") && (
        <KenBurnsSection key={`kb-${obj.id}`} obj={obj} />
      )}
      {obj.type === "text" && (
        <KineticTextSection key={`kt-${obj.id}`} obj={obj} sceneObjects={sceneObjects} />
      )}
    </>
  );
}

function MotionGroupSection({
  meta,
  sceneObjects,
}: {
  obj: CourseObject;
  meta: MotionGraphicMeta;
  sceneObjects: CourseObject[];
}) {
  const replaceObjectGroup = useStudioStore((s) => s.replaceObjectGroup);
  const params = meta.params;
  const commit = (patch: Partial<MotionGraphicParams>) => {
    const group = motionGraphicGroupOf(sceneObjects, meta.groupId);
    if (group.length === 0) return;
    const next = rebuildMotionGraphic(group, { ...params, ...patch }, (role) =>
      newVideoId(`mg-${role}`),
    );
    replaceObjectGroup(
      group.map((object) => object.id),
      next,
    );
  };
  const kindLabel =
    meta.kind === "title" ? "Title card" : meta.kind === "lowerThird" ? "Lower third" : "Callout";
  return (
    <>
      <div className="sub-title">Motion graphic: {kindLabel}</div>
      <label className="field">
        <span>{meta.kind === "callout" ? "Label" : "Text"}</span>
        <input
          defaultValue={params.text}
          key={`text-${params.text}`}
          onBlur={(e) => commit({ text: e.target.value })}
        />
      </label>
      {meta.kind !== "callout" && (
        <label className="field">
          <span>{meta.kind === "title" ? "Subtitle" : "Second line"}</span>
          <input
            defaultValue={params.subtext ?? ""}
            key={`subtext-${params.subtext ?? ""}`}
            onBlur={(e) => commit({ subtext: e.target.value })}
          />
        </label>
      )}
      <div className="field-row">
        {(
          [
            ["Text", "textColor"],
            ["Accent", "accentColor"],
            ["Background", "backgroundColor"],
          ] as const
        ).map(([label, key]) => (
          <label key={key} className="color-field">
            <span>{label}</span>
            <input
              type="color"
              value={/^#[0-9a-fA-F]{6}$/.test(params[key]) ? params[key] : "#3b82f6"}
              onChange={(e) => commit({ [key]: e.target.value })}
            />
          </label>
        ))}
      </div>
      <div className="effect-options">
        <label className="field-inline">
          Start
          <input
            type="number"
            min={0}
            step={50}
            defaultValue={params.startMs}
            key={`start-${params.startMs}`}
            onBlur={(e) => {
              const value = Number(e.target.value);
              if (Number.isFinite(value)) commit({ startMs: Math.max(0, value) });
            }}
          />
          ms
        </label>
        <label className="field-inline">
          Duration
          <input
            type="number"
            min={1}
            step={50}
            defaultValue={params.durationMs}
            key={`duration-${params.durationMs}`}
            onBlur={(e) => {
              const value = Number(e.target.value);
              if (Number.isFinite(value)) commit({ durationMs: Math.max(1, value) });
            }}
          />
          ms
        </label>
      </div>
    </>
  );
}

function FrameFields({
  label,
  frame,
  onChange,
}: {
  label: string;
  frame: KenBurnsFrame;
  onChange: (frame: KenBurnsFrame) => void;
}) {
  const num = (value: number, step: number, apply: (v: number) => void) => (
    <input
      type="number"
      step={step}
      value={Number.isFinite(value) ? value : 0}
      onChange={(e) => {
        const v = parseFloat(e.target.value);
        if (!Number.isNaN(v)) apply(v);
      }}
    />
  );
  return (
    <div className="effect-options">
      <span className="muted">{label}</span>
      <label className="field-inline">Scale{num(frame.scale, 0.05, (v) => onChange({ ...frame, scale: v }))}</label>
      <label className="field-inline">X{num(frame.x, 1, (v) => onChange({ ...frame, x: v }))}</label>
      <label className="field-inline">Y{num(frame.y, 1, (v) => onChange({ ...frame, y: v }))}</label>
    </div>
  );
}

function KenBurnsSection({ obj }: { obj: CourseObject }) {
  const updateObject = useStudioStore((s) => s.updateObject);
  const meta = getMotionMeta(obj);
  const kb = meta?.kind === "kenBurns" ? meta : undefined;
  const preset = (obj.animations?.presets ?? []).find((entry) => entry.name === "kenBurns");
  const [from, setFrom] = useState<KenBurnsFrame>(kb?.from ?? DEFAULT_KEN_BURNS.from);
  const [to, setTo] = useState<KenBurnsFrame>(kb?.to ?? DEFAULT_KEN_BURNS.to);
  const [start, setStart] = useState(preset?.start ?? Math.round((obj.timing?.start ?? 0) * 1000));
  const [duration, setDuration] = useState(
    preset?.duration ?? Math.round((obj.timing?.duration ?? 6) * 1000),
  );
  const commit = (next: CourseObject) =>
    updateObject(obj.id, {
      animations: next.animations,
      extensions: next.extensions,
    } as never);
  return (
    <>
      <div className="sub-title">Ken Burns</div>
      <p className="muted">Slow pan and zoom. Set the start and end framing, then apply.</p>
      <FrameFields label="Start frame" frame={from} onChange={setFrom} />
      <FrameFields label="End frame" frame={to} onChange={setTo} />
      <div className="effect-options">
        <label className="field-inline">
          Start
          <input type="number" min={0} step={50} value={start}
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setStart(Math.max(0, v)); }} />
          ms
        </label>
        <label className="field-inline">
          Duration
          <input type="number" min={1} step={50} value={duration}
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setDuration(Math.max(1, v)); }} />
          ms
        </label>
      </div>
      <div className="field-row">
        <button type="button" onClick={() => commit(applyKenBurns(obj, { from, to }, start, duration))}>
          {kb ? "Update Ken Burns" : "Apply Ken Burns"}
        </button>
        {kb && (
          <button type="button" onClick={() => commit(clearKenBurns(obj))}>
            Remove
          </button>
        )}
      </div>
    </>
  );
}

function KineticTextSection({
  obj,
  sceneObjects,
}: {
  obj: CourseObject;
  sceneObjects: CourseObject[];
}) {
  const updateObject = useStudioStore((s) => s.updateObject);
  const meta = getMotionMeta(obj);
  const kt = meta?.kind === "kineticText" ? meta : undefined;
  const entry = (obj.animations?.presets ?? []).find((preset) => isKineticPresetName(preset.name));
  const [preset, setPreset] = useState<KineticPresetName>(kt?.preset ?? "wordReveal");
  const [pace, setPace] = useState(kt?.paceToNarration ?? false);
  const [start, setStart] = useState(entry?.start ?? 0);
  const [duration, setDuration] = useState(entry?.duration ?? 2000);
  const commit = (next: CourseObject) =>
    updateObject(obj.id, {
      animations: next.animations,
      extensions: next.extensions,
    } as never);
  const apply = () => {
    let narrationWindowMs: { startMs: number; endMs: number } | undefined;
    if (pace) {
      const lines = sceneObjects
        .filter((object) => object.type === "character")
        .flatMap((object) => (object as CharacterObject).speech ?? [])
        .sort((a, b) => a.start - b.start);
      const line = lines[0];
      if (line) narrationWindowMs = { startMs: line.start, endMs: line.start + line.duration };
    }
    commit(
      applyKineticText(obj, preset, {
        startMs: start,
        durationMs: duration,
        paceToNarration: pace,
        ...(narrationWindowMs ? { narrationWindowMs } : {}),
      }),
    );
  };
  return (
    <>
      <div className="sub-title">Kinetic text</div>
      <label className="field">
        <span>Reveal</span>
        <select value={preset} onChange={(e) => setPreset(e.target.value as KineticPresetName)}>
          <option value="typewriterReveal">Typewriter</option>
          <option value="wordReveal">Word by word</option>
          <option value="lineReveal">Line by line</option>
        </select>
      </label>
      <div className="effect-options">
        <label className="field-inline">
          Start
          <input type="number" min={0} step={50} value={start}
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setStart(Math.max(0, v)); }} />
          ms
        </label>
        <label className="field-inline">
          Duration
          <input type="number" min={1} step={50} value={duration}
            onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) setDuration(Math.max(1, v)); }} />
          ms
        </label>
      </div>
      <label className="chk">
        <input type="checkbox" checked={pace} onChange={(e) => setPace(e.target.checked)} />
        Pace to narration
      </label>
      <div className="field-row">
        <button type="button" onClick={apply}>
          {kt ? "Update reveal" : "Apply reveal"}
        </button>
        {kt && (
          <button type="button" onClick={() => commit(clearKineticText(obj))}>
            Remove
          </button>
        )}
      </div>
    </>
  );
}

function ObjectMotionEditor({
  obj,
  pathEdit,
  setPathEdit,
  onChange,
}: {
  obj: CourseObject;
  pathEdit: boolean;
  setPathEdit: (v: boolean) => void;
  onChange: (motion: ObjectMotion | undefined) => void;
}) {
  const motion = objectMotionFor(obj);
  const pos = obj.position ?? {};
  const baseX = pos.x ?? 0;
  const baseY = pos.y ?? 0;
  const durationMs = Math.max(500, ((obj.timing?.duration ?? 3) * 1000));

  const trackFor = (prop: "x" | "y" | "scale" | "opacity") =>
    motion?.tracks?.find((t) => t.property === prop);

  const xTrack = trackFor("x");
  const yTrack = trackFor("y");
  const scaleTrack = trackFor("scale");
  const opacityTrack = trackFor("opacity");

  const currentEasing =
    (typeof xTrack?.keyframes[1]?.easing === "string" ? xTrack.keyframes[1].easing : undefined) ??
    (typeof scaleTrack?.keyframes[1]?.easing === "string" ? scaleTrack.keyframes[1].easing : undefined) ??
    (typeof opacityTrack?.keyframes[1]?.easing === "string" ? opacityTrack.keyframes[1].easing : undefined) ??
    "ease-in-out";

  const setTrackRange = (
    prop: "x" | "y" | "scale" | "opacity",
    startVal: number,
    endVal: number,
  ) => {
    const nextTracks = upsertStartEndTrack(
      motion?.tracks,
      prop,
      0,
      startVal,
      durationMs,
      endVal,
      currentEasing as (typeof MOTION_EASINGS)[number],
    );
    onChange({ ...motion, tracks: nextTracks });
  };

  const setEasing = (easing: (typeof MOTION_EASINGS)[number]) => {
    const nextTracks = (motion?.tracks ?? []).map((t) => ({
      ...t,
      keyframes: t.keyframes.map((k) => ({ ...k, easing })),
    }));
    const nextPath = motion?.path
      ? {
          ...motion.path,
          waypoints: motion.path.waypoints.map((w) => ({ ...w, easing })),
        }
      : undefined;
    onChange({ ...motion, tracks: nextTracks, path: nextPath });
  };

  const waypoints = motion?.path?.waypoints ?? [];

  return (
    <>
      <div className="sub-title">Motion</div>
      <label className="field">
        <span>Easing</span>
        <select
          aria-label="Motion easing"
          value={currentEasing}
          onChange={(e) => setEasing(e.target.value as (typeof MOTION_EASINGS)[number])}
        >
          {MOTION_EASINGS.map((name) => (
            <option key={name} value={name}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <div className="field-row">
        <label className="field-inline">
          X
          <input
            type="number"
            aria-label="Motion start X"
            defaultValue={xTrack?.keyframes[0]?.value ?? baseX}
            key={`mx0-${obj.id}-${xTrack?.keyframes[0]?.value ?? baseX}`}
            onBlur={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) setTrackRange("x", v, xTrack?.keyframes[1]?.value ?? baseX);
            }}
          />
          →
          <input
            type="number"
            aria-label="Motion end X"
            defaultValue={xTrack?.keyframes[1]?.value ?? baseX}
            key={`mx1-${obj.id}-${xTrack?.keyframes[1]?.value ?? baseX}`}
            onBlur={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) setTrackRange("x", xTrack?.keyframes[0]?.value ?? baseX, v);
            }}
          />
        </label>
      </div>
      <div className="field-row">
        <label className="field-inline">
          Y
          <input
            type="number"
            aria-label="Motion start Y"
            defaultValue={yTrack?.keyframes[0]?.value ?? baseY}
            key={`my0-${obj.id}-${yTrack?.keyframes[0]?.value ?? baseY}`}
            onBlur={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) setTrackRange("y", v, yTrack?.keyframes[1]?.value ?? baseY);
            }}
          />
          →
          <input
            type="number"
            aria-label="Motion end Y"
            defaultValue={yTrack?.keyframes[1]?.value ?? baseY}
            key={`my1-${obj.id}-${yTrack?.keyframes[1]?.value ?? baseY}`}
            onBlur={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) setTrackRange("y", yTrack?.keyframes[0]?.value ?? baseY, v);
            }}
          />
        </label>
      </div>
      <div className="field-row">
        <label className="field-inline">
          Scale
          <input
            type="number"
            step={0.1}
            min={0.1}
            aria-label="Motion start scale"
            defaultValue={scaleTrack?.keyframes[0]?.value ?? 1}
            key={`ms0-${obj.id}-${scaleTrack?.keyframes[0]?.value ?? 1}`}
            onBlur={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) setTrackRange("scale", v, scaleTrack?.keyframes[1]?.value ?? 1);
            }}
          />
          →
          <input
            type="number"
            step={0.1}
            min={0.1}
            aria-label="Motion end scale"
            defaultValue={scaleTrack?.keyframes[1]?.value ?? 1}
            key={`ms1-${obj.id}-${scaleTrack?.keyframes[1]?.value ?? 1}`}
            onBlur={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) setTrackRange("scale", scaleTrack?.keyframes[0]?.value ?? 1, v);
            }}
          />
        </label>
      </div>
      <div className="field-row">
        <label className="field-inline">
          Opacity
          <input
            type="number"
            step={0.1}
            min={0}
            max={1}
            aria-label="Motion start opacity"
            defaultValue={opacityTrack?.keyframes[0]?.value ?? 1}
            key={`mo0-${obj.id}-${opacityTrack?.keyframes[0]?.value ?? 1}`}
            onBlur={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) setTrackRange("opacity", v, opacityTrack?.keyframes[1]?.value ?? 1);
            }}
          />
          →
          <input
            type="number"
            step={0.1}
            min={0}
            max={1}
            aria-label="Motion end opacity"
            defaultValue={opacityTrack?.keyframes[1]?.value ?? 1}
            key={`mo1-${obj.id}-${opacityTrack?.keyframes[1]?.value ?? 1}`}
            onBlur={(e) => {
              const v = parseFloat(e.target.value);
              if (!Number.isNaN(v)) setTrackRange("opacity", opacityTrack?.keyframes[0]?.value ?? 1, v);
            }}
          />
        </label>
      </div>
      {obj.type !== "character" && (
        <>
          <button
            type="button"
            className={pathEdit ? "active" : ""}
            onClick={() => setPathEdit(!pathEdit)}
          >
            {pathEdit ? "📍 Path mode: ON — click stage" : "📍 Edit path on stage"}
          </button>
          {waypoints.length > 0 && (
            <label className="chk">
              <input
                type="checkbox"
                checked={motion?.path?.smooth ?? true}
                onChange={(e) =>
                  onChange({
                    ...motion,
                    path: { smooth: e.target.checked, waypoints },
                  })
                }
              />
              Smooth path
            </label>
          )}
          {waypoints.map((w, i) => (
            <div key={i} className="wp-row">
              <span className="wp-num">{i + 1}</span>
              <label>
                X
                <input
                  type="number"
                  defaultValue={w.x}
                  key={`owx${i}${w.x}`}
                  onBlur={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isNaN(v)) return;
                    const next = waypoints.map((wp, idx) => (idx === i ? { ...wp, x: v } : wp));
                    onChange({ ...motion, path: { smooth: motion?.path?.smooth ?? true, waypoints: next } });
                  }}
                />
              </label>
              <label>
                Y
                <input
                  type="number"
                  defaultValue={w.y}
                  key={`owy${i}${w.y}`}
                  onBlur={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isNaN(v)) return;
                    const next = waypoints.map((wp, idx) => (idx === i ? { ...wp, y: v } : wp));
                    onChange({ ...motion, path: { smooth: motion?.path?.smooth ?? true, waypoints: next } });
                  }}
                />
              </label>
              <label>
                T
                <input
                  type="number"
                  defaultValue={w.atMs}
                  min={0}
                  key={`owt${i}${w.atMs}`}
                  onBlur={(e) => {
                    const v = parseFloat(e.target.value);
                    if (Number.isNaN(v)) return;
                    const next = waypoints.map((wp, idx) => (idx === i ? { ...wp, atMs: v } : wp));
                    onChange({ ...motion, path: { smooth: motion?.path?.smooth ?? true, waypoints: next } });
                  }}
                />
              </label>
              <button
                type="button"
                aria-label="Remove waypoint"
                onClick={() => {
                  const next = waypoints.filter((_, idx) => idx !== i);
                  onChange({
                    ...motion,
                    path: next.length > 0 ? { smooth: motion?.path?.smooth ?? true, waypoints: next } : undefined,
                  });
                }}
              >
                ✕
              </button>
            </div>
          ))}
        </>
      )}
      {motion && (
        <button type="button" onClick={() => onChange(undefined)}>
          Clear motion
        </button>
      )}
    </>
  );
}

