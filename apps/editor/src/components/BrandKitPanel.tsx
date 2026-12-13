import { useState } from "react";
import { useStudioStore } from "../store";
import {
  applyBrandKitToProject,
  getProjectBrandKit,
  type BrandKit,
} from "../brandKit";

export function BrandKitPanel() {
  const project = useStudioStore((s) => s.project);
  const [kit, setKit] = useState<BrandKit>(() => getProjectBrandKit(project));
  const [applied, setApplied] = useState(false);

  const update = (patch: Partial<BrandKit>) => {
    setKit((prev) => ({ ...prev, ...patch }));
    setApplied(false);
  };

  const handleApply = () => {
    const next = applyBrandKitToProject(project, kit);
    useStudioStore.setState({ project: next });
    setApplied(true);
  };

  return (
    <div className="panel">
      <div className="panel-title">Brand Kit</div>
      <div className="audio-clip">
        <label>
          Logo URL or asset key
          <input
            type="text"
            placeholder="https://... or media/logo.png"
            value={kit.logoUrl ?? ""}
            onChange={(e) => update({ logoUrl: e.target.value || undefined })}
          />
        </label>
        <label>
          Primary colour
          <input
            type="color"
            value={kit.primaryColor}
            onChange={(e) => update({ primaryColor: e.target.value })}
          />
        </label>
        <label>
          Secondary colour
          <input
            type="color"
            value={kit.secondaryColor}
            onChange={(e) => update({ secondaryColor: e.target.value })}
          />
        </label>
        <label>
          Accent colour
          <input
            type="color"
            value={kit.accentColor}
            onChange={(e) => update({ accentColor: e.target.value })}
          />
        </label>
        <label>
          Heading font
          <input
            type="text"
            value={kit.headingFont}
            onChange={(e) => update({ headingFont: e.target.value })}
          />
        </label>
        <label>
          Body font
          <input
            type="text"
            value={kit.bodyFont}
            onChange={(e) => update({ bodyFont: e.target.value })}
          />
        </label>
        <button type="button" onClick={handleApply}>
          {applied ? "Applied to project" : "Apply to project"}
        </button>
      </div>
    </div>
  );
}
