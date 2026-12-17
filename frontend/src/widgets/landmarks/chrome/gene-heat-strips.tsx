import { cn } from "@/lib/utils";

import { formatLegendValue } from "../helpers";
import { type GeneHeatRow } from "./info-stats";
import { ColorRamp } from "./color-ramp";
import {
  Item,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { CHART_CAPTION } from "./sections";

function GeneHeatStripRow({ row }: { row: GeneHeatRow }) {
  return (
    <Item size="xs" data-testid="gene-heat-row">
      <ItemMedia>
        <span
          className="landmarks-layer-swatch size-2 shrink-0"
          style={{ background: row.color }}
          aria-hidden
        />
      </ItemMedia>
      <ItemContent>
        <ItemTitle className="min-w-0 truncate font-normal" title={row.name}>
          {row.name}
        </ItemTitle>
      </ItemContent>
      <span className="shrink-0 tabular-nums text-foreground/80">{row.pct}%</span>
    </Item>
  );
}

export function GeneHeatStrips({
  rows,
  xMax = 1,
}: {
  rows: GeneHeatRow[];
  xMax?: number;
}) {
  if (!rows.length) return null;
  const ramp = rows.map((row) => row.color);
  return (
    <div className="flex w-full flex-col gap-2" data-testid="gene-heat-strips">
      <ItemGroup>
        {rows.map((row) => (
          <GeneHeatStripRow key={row.name} row={row} />
        ))}
      </ItemGroup>
      <div className="flex items-center gap-2">
        <span className={CHART_CAPTION}>expression</span>
        <span className={CHART_CAPTION}>0</span>
        <ColorRamp
          colors={ramp.length ? ramp : ["var(--foreground)"]}
          label="Gene expression scale"
          className="min-w-0 flex-1"
        />
        <span className={cn(CHART_CAPTION, "tabular-nums")}>{formatLegendValue(xMax)}</span>
      </div>
    </div>
  );
}

export { INFO_HEAT_BINS } from "./info-stats";
