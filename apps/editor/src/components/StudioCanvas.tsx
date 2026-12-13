/**
 * StudioCanvas — the scene stage.
 *
 * Renders the current scene's objects at the preview clock time.
 * Click selects; in path-edit mode, clicks drop waypoints for the selected
 * character (coordinates in scene pixels).
 */
import {
  cameraFrameToCssTransform,
  depthScaleForY,
  resolveSceneCamera,
  type SceneCamera,
} from "@finch-studio/schema";
import { useEffect, useLayoutEffect, useRef, useState, type MouseEvent } from "react";
import type { CharacterObject } from "@finch-studio/core";
import {
  timelineClipRange,
  useStudioStore,
  useCurrentScene,
  useSelectedObject,
} from "../store";
import { StudioObjectRenderer } from "./StudioObjectRenderer";
import { sceneBackgroundCss } from "../content/bundledContent";
import { isMulticamObjectVisibleAt } from "../multicam";
import {
  baselineRevealClipPath,
  blockRevealOverlayStyle,
  effectiveAnimationsForObject,
  mergeAnimatedStyle,
  objectOutsideFrame,
  projectAspect,
  PROJECT_ASPECTS,
  SceneTimeContext,
  stageDimensions,
  timelineStyleFor,
} from "@finch-studio/animation";
import { safeZones } from "@finch-studio/schema";
import { wipeClipPath } from "@finch-studio/motion";
import {
  drawOnForObject,
  sampleDrawOnForObject,
  whiteboardSurfaceForScene,
} from "../drawOn";
import {
  appendPathWaypoint,
  objectMotionFor,
  sampleObjectMotion,
  withObjectMotion,
} from "../objectMotion";

/** The 16:9 stage size; other aspects use their own stage frame. */
export const SCENE_W = 1280;
export const SCENE_H = 720;

export function StudioCanvas({
  tMs,
  pathEdit,
}: {
  tMs: number | null;
  pathEdit: boolean;
}) {
  const scene = useCurrentScene();
  const selected = useSelectedObject();
  const project = useStudioStore((s) => s.project);
  const setProjectAspect = useStudioStore((s) => s.setProjectAspect);
  const duplicateAtAspect = useStudioStore((s) => s.duplicateAtAspect);
  const selectObject = useStudioStore((s) => s.selectObject);
  const updateObject = useStudioStore((s) => s.updateObject);
  const beginTimelineEdit = useStudioStore((s) => s.beginTimelineEdit);
  const endTimelineEdit = useStudioStore((s) => s.endTimelineEdit);
  const selectedObjectIds = useStudioStore((s) => s.selectedObjectIds);
  const addWaypoint = useStudioStore((s) => s.addWaypoint);
  const wrapRef = useRef<HTMLDivElement>(null);
  // Canvas object drag (issue #569): the stage objects had a click
  // handler only, so the pointer drag path was dead while the
  // Properties X/Y inputs worked. A drag selects the object, then
  // moves it through the same store update the Properties inputs
  // use, bracketed by the shared edit-origin pair the timeline drag
  // uses, so a whole drag lands as one undo step on release.
  const dragRef = useRef<{
    id: string;
    startX: number;
    startY: number;
    orig: { x: number; y: number; w: number; h: number };
  } | null>(null);
  const [scale, setScale] = useState(0.5);
  // Safe zone overlays and alignment guides (issue #13 ergonomics).
  const [showGuides, setShowGuides] = useState(false);
  useEffect(() => {
    const move = (e: { clientX: number; clientY: number }) => {
      const drag = dragRef.current;
      if (!drag) return;
      const x = Math.round(drag.orig.x + (e.clientX - drag.startX) / scale);
      const y = Math.round(drag.orig.y + (e.clientY - drag.startY) / scale);
      updateObject(drag.id, {
        position: { ...drag.orig, x, y },
      } as never);
    };
    const up = () => {
      if (!dragRef.current) return;
      dragRef.current = null;
      endTimelineEdit();
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    window.addEventListener("pointercancel", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      window.removeEventListener("pointercancel", up);
    };
  }, [scale, updateObject, endTimelineEdit]);

  // The stage frame follows the project aspect (issue #13): the canvas,
  // the safe-area preview, and exports all use this one frame.
  const aspect = projectAspect(project);
  const stage = stageDimensions(project);
  const stageW = stage.width;
  const stageH = stage.height;
  const zones = safeZones(aspect);

  // Fit the stage into the available width.
  useLayoutEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      const w = el.clientWidth;
      if (w > 0) setScale(Math.min(1, w / stageW));
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [stageW]);

  const onStageClick = (e: MouseEvent) => {
    if (!pathEdit || !selected) return;
    const rect = (e.currentTarget as HTMLDivElement).getBoundingClientRect();
    const x = Math.round((e.clientX - rect.left) / scale);
    const y = Math.round((e.clientY - rect.top) / scale);
    if (selected.type === "character") {
      const sel = selected as CharacterObject;
      const existing = sel.path ?? [];
      const t = existing.length > 0 ? Math.max(...existing.map((w) => w.t)) + 2000 : 0;
      addWaypoint(sel.id, { x, y, t });
      return;
    }
    const motion = objectMotionFor(selected) ?? {};
    const nextPath = appendPathWaypoint(motion.path, { x, y });
    const updated = withObjectMotion(selected, { ...motion, path: nextPath });
    updateObject(selected.id, {
      extensions: (updated as { extensions?: Record<string, unknown> }).extensions,
    } as never);
  };

  if (!scene) return <div className="studio-canvas-empty">No scene</div>;
  const stageStyle = {
    width: stageW,
    height: stageH,
    transform: `scale(${scale})`,
    transformOrigin: "top left",
    background: whiteboardSurfaceForScene(scene) ?? sceneBackgroundCss(scene.background),
  };
  const animatedStageStyle =
    tMs === null ? stageStyle : mergeAnimatedStyle(stageStyle, timelineStyleFor(scene.animations, tMs));

  const cameraProgress =
    scene.durationMs > 0 && tMs !== null ? Math.max(0, Math.min(1, tMs / scene.durationMs)) : 0;
  const cameraFrame = resolveSceneCamera(
    (scene as { camera?: SceneCamera }).camera,
    cameraProgress,
    stageW,
    stageH,
  );
  const cameraTransform = cameraFrameToCssTransform(cameraFrame);

  return (
    <div className="studio-canvas-wrap" ref={wrapRef}>
      <div
        className="studio-stage-frame"
        style={{ width: stageW * scale, height: stageH * scale }}
      >
        <div
          className={`studio-stage${pathEdit ? " path-edit" : ""}`}
          style={animatedStageStyle}
          onClick={onStageClick}
        >
          <div
            className="studio-stage-camera"
            style={{
              width: "100%",
              height: "100%",
              position: "relative",
              transformOrigin: "50% 50%",
              transform: cameraTransform,
            }}
          >
          <SceneTimeContext.Provider value={tMs}>
            {scene.objects
              .filter((o) => {
                if (o.visible === false) return false;
                const range = timelineClipRange(o, scene.durationMs);
                const time = tMs ?? 0;
                if (!(time >= range.startMs && time < range.startMs + range.durationMs)) {
                  return false;
                }
                // Multicam (#47): only the resolved angle is on stage.
                if (!isMulticamObjectVisibleAt(scene, o, time)) return false;
                // Whiteboard draw-on: hidden before the draw and after
                // an erase, resolved by the shared motion sampler.
                if (tMs !== null) {
                  const sample = sampleDrawOnForObject(o, range, tMs);
                  if (sample && !sample.visible) return false;
                }
                return true;
              })
              .map((o) => {
                const pos = o.position ?? {};
                const isSel = selectedObjectIds.includes(o.id);
                // Objects that sit outside the current stage frame stay
                // in the project and are visibly marked, never hidden.
                const outside = objectOutsideFrame(o, stage);
                const objectStyle = {
                  left: pos.x ?? 0,
                  top: pos.y ?? 0,
                  width: pos.w ?? 200,
                  height: pos.h ?? 100,
                };
                const range = timelineClipRange(o, scene.durationMs);
                const drawSample =
                  tMs === null ? null : sampleDrawOnForObject(o, range, tMs);
                const drawTreatment = drawOnForObject(o);
                const effAnims = effectiveAnimationsForObject(o);
                let style = mergeAnimatedStyle(
                  objectStyle,
                  tMs === null ? {} : timelineStyleFor(effAnims, tMs),
                );
                const objMotion = tMs === null ? null : sampleObjectMotion(o, tMs);
                if (objMotion) {
                  if (objMotion.x !== undefined) style = { ...style, left: objMotion.x };
                  if (objMotion.y !== undefined) style = { ...style, top: objMotion.y };
                  if (objMotion.opacity !== undefined) style = { ...style, opacity: objMotion.opacity };
                  if (objMotion.scale !== undefined) {
                    style = {
                      ...style,
                      transform: style?.transform
                        ? `${style.transform} scale(${objMotion.scale})`
                        : `scale(${objMotion.scale})`,
                    };
                  }
                }
                // Baseline Reveal (issue #112): mask the part of the
                // object still below its baseline while it rises. A
                // draw-on wipe below takes precedence when both apply.
                const baselineClip =
                  tMs === null ? undefined : baselineRevealClipPath(effAnims, tMs);
                if (baselineClip && style?.clipPath === undefined) {
                  style = { ...style, clipPath: baselineClip };
                }
                if (drawSample && (o.type === "text" || o.type === "image")) {
                  // Text and images reveal with the wipe that matches
                  // the shape stroke progress at the same timestamp.
                  style = { ...style, clipPath: wipeClipPath(drawSample.progress) };
                }
                // Block Reveal (issue #112): the solid block riding
                // the reveal front, drawn over the object content.
                const blockOverlay =
                  tMs === null ? null : blockRevealOverlayStyle(effAnims, tMs);
                return (
                  <div
                    key={o.id}
                    className={`studio-obj${isSel ? " selected" : ""}${outside ? " out-of-frame" : ""}`}
                    data-out-of-frame={outside || undefined}
                    style={style}
                    onClick={(e) => {
                      e.stopPropagation();
                      if (!pathEdit) selectObject(o.id, e.shiftKey);
                    }}
                    onPointerDown={(e) => {
                      if (pathEdit || e.button !== 0 || e.shiftKey) return;
                      if (
                        (e.target as HTMLElement).closest(
                          "button, a, input, select, textarea",
                        )
                      )
                        return;
                      if (!selectedObjectIds.includes(o.id)) selectObject(o.id);
                      const pos = o.position ?? {};
                      dragRef.current = {
                        id: o.id,
                        startX: e.clientX,
                        startY: e.clientY,
                        orig: {
                          x: pos.x ?? 0,
                          y: pos.y ?? 0,
                          w: pos.w ?? 200,
                          h: pos.h ?? 100,
                        },
                      };
                      beginTimelineEdit();
                    }}
                  >
                    {(() => {
                      const depthScale = depthScaleForY(
                        pos.y ?? 0,
                        stageH,
                        (scene as { depthScaling?: boolean }).depthScaling,
                      );
                      return (
                        <div
                          style={{
                            width: "100%",
                            height: "100%",
                            transform: depthScale !== 1 ? `scale(${depthScale})` : undefined,
                            transformOrigin: "50% 100%",
                          }}
                        >
                          <StudioObjectRenderer
                            object={o}
                            drawOn={
                              drawSample && drawTreatment
                                ? { sample: drawSample, treatment: drawTreatment }
                                : undefined
                            }
                          />
                        </div>
                      );
                    })()}
                    {blockOverlay && (
                      <div className="studio-block-reveal" style={blockOverlay} />
                    )}
                    {isSel && <div className="studio-sel-ring" />}
                    {outside && (
                      <div className="studio-oof-badge">Outside frame</div>
                    )}
                  </div>
                );
              })}
            {pathEdit && selected?.type === "character" &&
              (selected as CharacterObject).path?.map((w, i) => (
                <div
                  key={i}
                  className="char-path-dot"
                  style={{ left: w.x, top: w.y }}
                  title={`Waypoint ${i + 1} @ ${w.t}ms`}
                />
              ))}
            {pathEdit && selected && selected.type !== "character" &&
              objectMotionFor(selected)?.path?.waypoints.map((w, i) => (
                <div
                  key={i}
                  className="char-path-dot"
                  style={{ left: w.x, top: w.y }}
                  title={`Waypoint ${i + 1} @ ${w.atMs}ms`}
                />
              ))}
          </SceneTimeContext.Provider>
          </div>
          {showGuides && (
            <>
              <div
                className="guide-title-safe"
                title="Title safe area"
                style={{
                  left: `${zones.titleSafe.x * 100}%`,
                  top: `${zones.titleSafe.y * 100}%`,
                  width: `${zones.titleSafe.w * 100}%`,
                  height: `${zones.titleSafe.h * 100}%`,
                }}
              />
              <div
                className="guide-social-safe"
                title="Social safe area"
                style={{
                  left: `${zones.socialSafe.x * 100}%`,
                  top: `${zones.socialSafe.y * 100}%`,
                  width: `${zones.socialSafe.w * 100}%`,
                  height: `${zones.socialSafe.h * 100}%`,
                }}
              />
              <div className="guide-center-v" />
              <div className="guide-center-h" />
            </>
          )}
        </div>
      </div>
      <div className="stage-controls">
        <div className="aspect-switch" role="group" aria-label="Stage aspect">
          <span className="aspect-switch-label">Stage aspect</span>
          {PROJECT_ASPECTS.map((value) => (
            <button
              key={value}
              type="button"
              className={`guide-toggle${value === aspect ? " active" : ""}`}
              aria-pressed={value === aspect}
              onClick={() => setProjectAspect(value)}
            >
              {value}
            </button>
          ))}
        </div>
        <div className="aspect-switch" role="group" aria-label="Duplicate at aspect">
          <span className="aspect-switch-label">Duplicate at</span>
          {PROJECT_ASPECTS.filter((value) => value !== aspect).map((value) => (
            <button
              key={value}
              type="button"
              className="guide-toggle"
              onClick={() => duplicateAtAspect(value)}
            >
              {value}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="guide-toggle"
          aria-pressed={showGuides}
          onClick={() => setShowGuides((v) => !v)}
        >
          {showGuides ? "Hide safe zones" : "Show safe zones"}
        </button>
      </div>
      {pathEdit && (
        <div className="studio-path-hint">
          📍 Click on the stage to drop waypoints for{" "}
          <strong>{selected?.name ?? "the character"}</strong>
        </div>
      )}
    </div>
  );
}
