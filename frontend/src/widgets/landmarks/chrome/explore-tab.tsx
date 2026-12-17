import { useEffect, useState } from "react";

import { FieldDescription } from "@/components/ui/field";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

import type { EngineHandle } from "../engine";
import type { LandmarksModel } from "../use-landmarks-model";
import {
  activateCategories,
  activateEmbedding,
  activateGenes,
  activateNumeric,
  colorSignal,
  colorSignalDetail,
  type ColorSignal,
} from "./coloring";
import {
  CategoriesControls,
  EmbeddingCombobox,
  NumericObsCombobox,
} from "./explore-panel";
import { GenesCombobox } from "./genes-legend";
import { InfoPanel } from "./info-panel";
import { MinimiseColorChip } from "./minimise-color-chip";
import { RasterSection } from "./raster-section";
import { EMBEDDED_PANEL, STACK_GAP_SM } from "./sections";

/** Explore tab: color-by controls. Info lives on its own shell tab. */
export function ExploreTab({
  lm,
  engine = null,
  minimise = false,
  rightCardExpanded = true,
  onExpandRightCard,
  showInfo = true,
}: {
  lm: LandmarksModel;
  engine?: EngineHandle | null;
  minimise?: boolean;
  rightCardExpanded?: boolean;
  onExpandRightCard?: () => void;
  showInfo?: boolean;
}) {
  const modelSignal = colorSignal(lm);
  const [colorBy, setColorBy] = useState<ColorSignal>(modelSignal);

  useEffect(() => {
    setColorBy(modelSignal);
  }, [modelSignal]);

  const onColorBy = (next: string) => {
    if (
      next !== "categories" &&
      next !== "numeric" &&
      next !== "genes" &&
      next !== "embedding"
    ) {
      return;
    }
    setColorBy(next as ColorSignal);
    if (next === "categories") activateCategories(lm);
    else if (next === "numeric") activateNumeric(lm);
    else if (next === "genes") activateGenes(lm);
    else activateEmbedding(lm);
  };

  const detail = colorSignalDetail(lm, colorBy);
  const chipMode = minimise && !rightCardExpanded;

  return (
    <div
      className={cn(
        EMBEDDED_PANEL,
        "landmarks__explore-panel landmarks-float-clip flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden",
      )}
      data-testid="info-explore-stack"
    >
      {chipMode ? (
        <MinimiseColorChip lm={lm} onExpand={() => onExpandRightCard?.()} />
      ) : null}
      {chipMode ? null : (
      <div className="landmarks__chrome-stack-body flex min-h-0 flex-1 flex-col">
        <Tabs
          value={colorBy}
          onValueChange={onColorBy}
          className="flex min-h-0 flex-1 flex-col gap-2"
          data-testid="explore-color-by"
        >
          <TabsList aria-label="Color" className="w-full">
            {(lm.category_columns?.length ?? 0) > 0 ? (
              <TabsTrigger value="categories">cat</TabsTrigger>
            ) : null}
            <TabsTrigger value="numeric">num</TabsTrigger>
            <TabsTrigger value="genes">genes</TabsTrigger>
            <TabsTrigger value="embedding">embed</TabsTrigger>
          </TabsList>
          <span className="sr-only absolute" data-testid="explore-coloring-by">
            {detail}
          </span>

          {showInfo ? (
            <InfoPanel lm={lm} engine={engine} embedded bare />
          ) : null}

          <RasterSection lm={lm} />

          <ScrollArea className="min-h-0 min-w-0 flex-1" data-testid="explore-panel">
            <div data-testid="explore-color-controls">
              <TabsContent value="categories" className="flex-none">
                <CategoriesControls lm={lm} signal={colorBy} />
              </TabsContent>
              <TabsContent value="numeric" className="flex-none">
                <NumericObsCombobox lm={lm} />
              </TabsContent>
              <TabsContent value="genes" className="flex-none">
                {lm.gene_names.length ? (
                  <GenesCombobox lm={lm} />
                ) : (
                  <FieldDescription>
                    No genes loaded. Pass genes=… to LandmarksWidget (default:
                    all var names) or call set_expression.
                  </FieldDescription>
                )}
              </TabsContent>
              <TabsContent value="embedding" className="flex-none">
                <div className={STACK_GAP_SM}>
                  <EmbeddingCombobox lm={lm} />
                </div>
              </TabsContent>
            </div>
          </ScrollArea>
        </Tabs>
      </div>
      )}
    </div>
  );
}
