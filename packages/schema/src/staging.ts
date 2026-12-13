export interface DepthScalingConfig {
  enabled: boolean;
  /** Scale factor at the top of the stage (horizon). Default 0.75. */
  minScale?: number;
  /** Scale factor at the bottom of the stage (foreground). Default 1.15. */
  maxScale?: number;
}

export const DEFAULT_DEPTH_MIN_SCALE = 0.75;
export const DEFAULT_DEPTH_MAX_SCALE = 1.15;

export function depthScaleForY(
  y: number,
  stageHeight: number,
  config: boolean | DepthScalingConfig | undefined,
): number {
  const enabled = typeof config === "boolean" ? config : config?.enabled ?? false;
  if (!enabled || stageHeight <= 0 || !Number.isFinite(y)) return 1;

  const minScale =
    typeof config === "object" && config.minScale !== undefined
      ? config.minScale
      : DEFAULT_DEPTH_MIN_SCALE;
  const maxScale =
    typeof config === "object" && config.maxScale !== undefined
      ? config.maxScale
      : DEFAULT_DEPTH_MAX_SCALE;

  const t = Math.max(0, Math.min(1, y / stageHeight));
  return minScale + (maxScale - minScale) * t;
}
