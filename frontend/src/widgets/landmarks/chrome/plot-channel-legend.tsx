import type { ReactNode } from "react";

import {
  Item,
  ItemContent,
  ItemGroup,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { cn } from "@/lib/utils";

import { GENE_COLORS, blendHex, geneColor } from "../helpers";
import type { LandmarksModel } from "../use-landmarks-model";
import { colorSignal } from "./coloring";
import { ColorRamp } from "./color-ramp";
import { cubeCornerLabel } from "./rgb-cube";
import { RgbCubeLegend } from "./rgb-cube-legend";

/**
 * Compact gene / embed channel key, parked flush in the info chart well
 * top-right so the plot leads and the key supports without a chip chrome.
 */
export function PlotChannelLegend({ lm }: { lm: LandmarksModel }) {
  const signal = colorSignal(lm);
  if (lm.color_mode === "obs") return null;
  if (signal === "genes") return <GenesPlotLegend lm={lm} />;
  if (signal === "embedding") return <EmbedPlotCube lm={lm} />;
  return null;
}

function LegendAnchor({
  children,
  className,
  testId,
  interactive = false,
}: {
  children: ReactNode;
  className?: string;
  testId: string;
  /** Cube hover needs pointer events. */
  interactive?: boolean;
}) {
  return (
    <div
      className={cn(
        "absolute top-1 right-2 z-10 flex max-w-[55%] flex-col items-end",
        interactive ? "pointer-events-auto" : "pointer-events-none",
        className,
      )}
      data-testid={testId}
    >
      {children}
    </div>
  );
}

function VerticalChannelBar({ colors }: { colors: string[] }) {
  const stops =
    colors.length === 1
      ? ["var(--background)", colors[0]!]
      : [colors[0]!, blendHex(colors[0]!, colors[1]!), colors[1]!];
  return <ColorRamp colors={stops} label="Expression scale" className="h-10 w-2.5" />;
}

function GenesPlotLegend({ lm }: { lm: LandmarksModel }) {
  const selected = lm.active_genes || [];
  if (colorSignal(lm) !== "genes" || !selected.length) return null;

  if (selected.length === GENE_COLORS.length) {
    return (
      <LegendAnchor testId="genes-channel-legend" interactive>
        <RgbCubeLegend labels={selected.slice(0, 3)} labelMode="name" />
      </LegendAnchor>
    );
  }

  const colors = selected.length > GENE_COLORS.length ? [geneColor(0, selected.length)] : selected.map((_, i) => geneColor(i, selected.length));
  return (
    <LegendAnchor testId="genes-channel-legend">
      <ItemGroup>
        {selected.map((name, i) => (
          <Item key={name} size="xs">
            <ItemMedia>
              <span
                className="landmarks-layer-swatch size-2 shrink-0"
                style={{ background: geneColor(i, selected.length) }}
                aria-hidden
              />
            </ItemMedia>
            <ItemContent>
              <ItemTitle className="truncate">{name}</ItemTitle>
            </ItemContent>
          </Item>
        ))}
      </ItemGroup>
      <VerticalChannelBar colors={colors} />
    </LegendAnchor>
  );
}

/** Embed cube in the chart corner — dim labels appear on hover. */
function EmbedPlotCube({ lm }: { lm: LandmarksModel }) {
  const labels = lm.embedding_channel_labels || [];
  if (lm.color_mode !== "embedding" && lm.raster_basis !== "embedding") {
    return null;
  }
  if (!labels.length) return null;

  if (labels.length >= 3) {
    return (
      <LegendAnchor testId="embed-channel-cube" interactive>
        <RgbCubeLegend
          labels={labels.slice(0, 3).map((label, i) => cubeCornerLabel(label, i))}
          labelMode="index"
        />
      </LegendAnchor>
    );
  }

  const colors = labels.map((_, i) => GENE_COLORS[i % GENE_COLORS.length]);
  return (
    <LegendAnchor testId="info-channel-legend">
      <VerticalChannelBar colors={colors} />
    </LegendAnchor>
  );
}
