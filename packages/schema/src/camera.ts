export type CameraPreset =
  | 'none'
  | 'pan-left'
  | 'pan-right'
  | 'pan-up'
  | 'pan-down'
  | 'zoom-in'
  | 'zoom-out'
  | 'custom';

export interface CameraFrame {
  /** Horizontal pan offset in stage pixels (0 = centered). */
  x: number;
  /** Vertical pan offset in stage pixels (0 = centered). */
  y: number;
  /** Zoom factor (1 = 100%, >1 = zoomed in). */
  zoom: number;
}

export interface SceneCamera {
  preset: CameraPreset;
  startFrame?: CameraFrame;
  endFrame?: CameraFrame;
}

export const NEUTRAL_CAMERA_FRAME: CameraFrame = { x: 0, y: 0, zoom: 1 };

export const CAMERA_PRESET_LABELS: Record<CameraPreset, string> = {
  none: 'None',
  'pan-left': 'Pan left',
  'pan-right': 'Pan right',
  'pan-up': 'Pan up',
  'pan-down': 'Pan down',
  'zoom-in': 'Zoom in',
  'zoom-out': 'Zoom out',
  custom: 'Custom',
};

function clampZoom(zoom: number): number {
  if (!Number.isFinite(zoom)) return 1;
  return Math.max(0.25, Math.min(4, zoom));
}

function easeInOut(t: number): number {
  const clamped = Math.max(0, Math.min(1, t));
  return clamped < 0.5
    ? 2 * clamped * clamped
    : 1 - Math.pow(-2 * clamped + 2, 2) / 2;
}

export function getPresetCameraFrames(
  preset: CameraPreset,
  stageWidth: number,
  stageHeight: number,
): { start: CameraFrame; end: CameraFrame } {
  const panX = Math.round(stageWidth * 0.06);
  const panY = Math.round(stageHeight * 0.06);

  switch (preset) {
    case 'none':
      return { start: { x: 0, y: 0, zoom: 1 }, end: { x: 0, y: 0, zoom: 1 } };
    case 'zoom-in':
      return { start: { x: 0, y: 0, zoom: 1 }, end: { x: 0, y: 0, zoom: 1.2 } };
    case 'zoom-out':
      return { start: { x: 0, y: 0, zoom: 1.2 }, end: { x: 0, y: 0, zoom: 1 } };
    case 'pan-left':
      return { start: { x: panX, y: 0, zoom: 1.12 }, end: { x: -panX, y: 0, zoom: 1.12 } };
    case 'pan-right':
      return { start: { x: -panX, y: 0, zoom: 1.12 }, end: { x: panX, y: 0, zoom: 1.12 } };
    case 'pan-up':
      return { start: { x: 0, y: panY, zoom: 1.12 }, end: { x: 0, y: -panY, zoom: 1.12 } };
    case 'pan-down':
      return { start: { x: 0, y: -panY, zoom: 1.12 }, end: { x: 0, y: panY, zoom: 1.12 } };
    case 'custom':
      return { start: { x: 0, y: 0, zoom: 1 }, end: { x: 0, y: 0, zoom: 1 } };
  }
}

export function resolveSceneCamera(
  camera: SceneCamera | undefined,
  progress: number,
  stageWidth: number,
  stageHeight: number,
): CameraFrame {
  if (!camera || camera.preset === 'none') {
    return NEUTRAL_CAMERA_FRAME;
  }

  const { start: presetStart, end: presetEnd } = getPresetCameraFrames(
    camera.preset,
    stageWidth,
    stageHeight,
  );

  const start = camera.preset === 'custom' && camera.startFrame
    ? {
        x: Number.isFinite(camera.startFrame.x) ? camera.startFrame.x : 0,
        y: Number.isFinite(camera.startFrame.y) ? camera.startFrame.y : 0,
        zoom: clampZoom(camera.startFrame.zoom),
      }
    : presetStart;

  const end = camera.preset === 'custom' && camera.endFrame
    ? {
        x: Number.isFinite(camera.endFrame.x) ? camera.endFrame.x : 0,
        y: Number.isFinite(camera.endFrame.y) ? camera.endFrame.y : 0,
        zoom: clampZoom(camera.endFrame.zoom),
      }
    : presetEnd;

  const t = easeInOut(progress);
  return {
    x: start.x + (end.x - start.x) * t,
    y: start.y + (end.y - start.y) * t,
    zoom: start.zoom + (end.zoom - start.zoom) * t,
  };
}

export function isNeutralCameraFrame(frame: CameraFrame): boolean {
  return frame.x === 0 && frame.y === 0 && frame.zoom === 1;
}

export function cameraFrameToCssTransform(frame: CameraFrame): string | undefined {
  if (isNeutralCameraFrame(frame)) return undefined;
  return `translate(${frame.x}px, ${frame.y}px) scale(${frame.zoom})`;
}

export function applyCameraToCanvas(
  ctx: CanvasRenderingContext2D,
  frame: CameraFrame,
  stageWidth: number,
  stageHeight: number,
): void {
  if (isNeutralCameraFrame(frame)) return;
  ctx.translate(stageWidth / 2 + frame.x, stageHeight / 2 + frame.y);
  ctx.scale(frame.zoom, frame.zoom);
  ctx.translate(-stageWidth / 2, -stageHeight / 2);
}
