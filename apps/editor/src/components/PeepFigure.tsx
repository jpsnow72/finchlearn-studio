import { useEffect, useState } from "react";
import { loadPeepSvg, type PeepDef } from "../peeps";

export function PeepFigure({ def }: { def: PeepDef }) {
  const [svg, setSvg] = useState<string>("");

  useEffect(() => {
    let cancelled = false;
    loadPeepSvg(def).then((composed) => {
      if (!cancelled) setSvg(composed);
    });
    return () => {
      cancelled = true;
    };
  }, [def.pose, def.head, def.face, def.facialHair, def.accessory, def.colors.skin, def.colors.clothing, def.colors.ink]);

  if (!svg) {
    return <div className="studio-placeholder">Peep</div>;
  }

  return (
    <div
      className="peep-figure"
      style={{ width: "100%", height: "100%", display: "flex", alignItems: "center", justifyContent: "center" }}
      dangerouslySetInnerHTML={{ __html: svg }}
    />
  );
}
