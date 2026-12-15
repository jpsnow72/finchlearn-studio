export interface FilmCraftTourStep {
  id: string;
  title: string;
  body: string;
  targetSelector: string;
  placement: "right" | "top" | "bottom" | "left";
}

export const FILMCRAFT_TOUR_STEPS: readonly FilmCraftTourStep[] = [
  {
    id: "pick-media",
    title: "Pick or upload media",
    body: "Browse Course Media, Finch Stock, and Unsplash from the 3-source rail, or drag files directly onto the rail to upload.",
    targetSelector: '[data-testid="finch-media-source-rail"]',
    placement: "right",
  },
  {
    id: "drag-to-timeline",
    title: "Drag a clip onto the timeline",
    body: "Drag any media item from the rail onto the timeline tracks to place it in your sequence.",
    targetSelector:
      '[data-testid="timeline-area"], [data-testid="fc-adv-timeline"], [data-testid="craft-host-viewport"]',
    placement: "top",
  },
  {
    id: "trim-and-split",
    title: "Trim and split clips",
    body: "Drag clip edges to trim or use the split tool at the playhead to cut and rearrange your footage.",
    targetSelector:
      '[data-testid="timeline-area"], [data-testid="fc-adv-timeline"], [data-testid="craft-host-viewport"]',
    placement: "top",
  },
  {
    id: "captions",
    title: "Add or edit captions",
    body: "Select the Captions tab in the inspector or use the captions track to add and time captions.",
    targetSelector:
      '[data-testid="inspector-panel"], [data-testid="timeline-area"], [data-testid="craft-host-viewport"]',
    placement: "left",
  },
  {
    id: "preview",
    title: "Preview with captions",
    body: "Play back your sequence in the program monitor to check pacing, audio, and caption timing.",
    targetSelector:
      '[data-testid="preview-stage"], [data-testid="fc-adv-program-monitor"], [data-testid="craft-host-viewport"]',
    placement: "bottom",
  },
  {
    id: "save-and-export",
    title: "Save and export to the shared library",
    body: "Save your finished video back to the shared library or export standalone packages.",
    targetSelector:
      '[data-testid="filmcraft-save-and-return-btn"], [data-testid="filmcraft-standalone-export-btn"]',
    placement: "bottom",
  },
];
