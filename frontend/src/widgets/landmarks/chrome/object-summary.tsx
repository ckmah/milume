import { Badge } from "@/components/ui/badge";

import type { LandmarksModel } from "../use-landmarks-model";
import { objectSummary } from "./info-panel";

/** Top bar: what is selected, ahead of what can be done with it. */
export function ObjectSummary({ lm }: { lm: LandmarksModel }) {
  const { primary, detail } = objectSummary(lm);
  if (!primary) return null;
  const text = detail ? `${primary} · ${detail}` : primary;
  return (
    <Badge variant="secondary" className="landmarks-shell__object tabular-nums" data-testid="object-summary" title={text}>
      <span className="truncate">{text}</span>
    </Badge>
  );
}
