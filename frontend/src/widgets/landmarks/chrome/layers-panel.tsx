import { useEffect, useState } from "react";
import { XIcon } from "lucide-react";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Button } from "@/components/ui/button";
import { FieldDescription } from "@/components/ui/field";
import { ItemGroup } from "@/components/ui/item";
import { cn } from "@/lib/utils";

import { landmarkColor } from "../helpers";
import type { LandmarksModel } from "../use-landmarks-model";
import type { ChipSnapshot } from "./cube-snapshots";
import type { EngineHandle } from "../engine";
import { LayerItem } from "./layer-item";
import { LayersStackSection } from "./layers-stack-section";
import { PseudospaceGroup, SparkleButton } from "./pseudospace-group";

const DOCK_SECTIONS = ["neighborhoods", "landmarks", "layers"] as const;
type DockSection = (typeof DOCK_SECTIONS)[number];

function clearSelection(lm: LandmarksModel) {
  lm.select("", -1);
}

export type PanelSectionPin = {
  label: string;
  color: string;
  onClear: () => void;
  clearLabel: string;
};

function SectionPin({ pin }: { pin: PanelSectionPin }) {
  return (
    <span
      className="landmarks-panel-section-header__pin"
      onClick={(event) => event.stopPropagation()}
    >
      <span
        className="landmarks-panel-section-header__pin-dot"
        style={{ backgroundColor: pin.color }}
        aria-hidden
      />
      <span className="landmarks-panel-section-header__pin-label">{pin.label}</span>
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="landmarks-panel-section-header__pin-clear"
        aria-label={pin.clearLabel}
        onClick={(event) => {
          event.stopPropagation();
          pin.onClear();
        }}
      >
        <XIcon />
      </Button>
    </span>
  );
}

/**
 * Left dock. Neighborhoods, Landmarks, and Layers share one single-open Accordion.
 */
export function LayersPanel({
  lm,
  engine = null,
  grouping: groupingProp,
  onGroupingChange,
  pseudospaceOrder: orderProp,
  onPseudospaceOrderChange,
  onFocusEntry,
  displayLabel = "Layers",
  stacked = false,
}: {
  lm: LandmarksModel;
  engine?: EngineHandle | null;
  snapshots?: Map<string, ChipSnapshot>;
  snapshotVersion?: number;
  stackZ?: [number, number] | null;
  onFocusEntry?: (index: number) => void;
  grouping?: boolean;
  onGroupingChange?: (on: boolean) => void;
  pseudospaceOrder?: string[];
  onPseudospaceOrderChange?: (order: string[]) => void;
  /** Name of the third section, which holds the layer display settings. */
  displayLabel?: string;
  /** Sections open independently and stack from the top, so one never moves another's content away. */
  stacked?: boolean;
}) {
  const { neighborhoods, landmarks, selected_kind, selected_index } = lm;
  const [open, setOpen] = useState<string[]>(["landmarks"]);
  const [groupingLocal, setGroupingLocal] = useState(false);
  const [orderLocal, setOrderLocal] = useState<string[]>([]);
  const grouping = groupingProp ?? groupingLocal;
  const pseudospaceOrder = orderProp ?? orderLocal;
  const setGrouping = (on: boolean) => {
    onGroupingChange?.(on);
    if (groupingProp === undefined) setGroupingLocal(on);
  };
  const setPseudospaceOrder = (order: string[]) => {
    onPseudospaceOrderChange?.(order);
    if (orderProp === undefined) setOrderLocal(order);
  };

  useEffect(() => {
    if (!grouping) return;
    setOpen((current) => (stacked ? [...new Set([...current, "landmarks"])] : ["landmarks"]));
  }, [grouping, stacked]);

  const neighborhoodPin =
    selected_kind === "neighborhood" && selected_index >= 0 && neighborhoods[selected_index]
      ? {
          label: String(neighborhoods[selected_index].name),
          color: "#8ebfb6",
          onClear: () => clearSelection(lm),
          clearLabel: `Clear neighborhood ${neighborhoods[selected_index].name}`,
        }
      : null;

  const landmarkPin =
    selected_kind === "landmark" && selected_index >= 0 && landmarks[selected_index]
      ? {
          label: String(landmarks[selected_index].id),
          color: landmarkColor(landmarks[selected_index], selected_index),
          onClear: () => clearSelection(lm),
          clearLabel: `Clear landmark ${landmarks[selected_index].id}`,
        }
      : null;

  const sectionOpen = (id: DockSection) => open.includes(id);

  return (
    <div
      className={cn(
        "landmarks__layers-panel landmarks-float landmarks-float--panel pointer-events-auto flex h-full min-h-0 max-h-full flex-1 flex-col overflow-hidden",
      )}
    >
      <Accordion
        multiple={stacked}
        value={open}
        onValueChange={(next) => setOpen(next as string[])}
        className="landmarks-panel-sections flex min-h-0 flex-1 flex-col overflow-hidden rounded-none border-0"
      >
        <AccordionItem
          value="neighborhoods"
          data-testid="panel-section-neighborhoods"
          className={cn(
            "landmarks-panel-section",
            sectionOpen("neighborhoods") && "landmarks-panel-section--open",
          )}
        >
          <AccordionTrigger
            aria-label={sectionOpen("neighborhoods") ? "Collapse Neighborhoods" : "Expand Neighborhoods"}
          >
            <span className="landmarks-panel-section-header__label">Neighborhoods</span>
            {neighborhoodPin && !sectionOpen("neighborhoods") ? <SectionPin pin={neighborhoodPin} /> : null}
          </AccordionTrigger>
          <AccordionContent className="landmarks-panel-section__scroll overflow-y-auto">
            {neighborhoods.length ? (
              <ItemGroup>
                {neighborhoods.map((rule, i) => (
                  <LayerItem
                    key={`${rule.uid}-${i}`}
                    testId="neighborhood-row"
                    active={selected_kind === "neighborhood" && selected_index === i}
                    color="#8ebfb6"
                    swatchVariant="selection"
                    label={rule.name}
                    onSelect={() => lm.select("neighborhood", i)}
                    onRename={(next) => lm.renameNeighborhood(i, next)}
                    onDelete={() => lm.deleteNeighborhood(i)}
                  />
                ))}
              </ItemGroup>
            ) : (
              <FieldDescription>No neighborhoods yet.</FieldDescription>
            )}
          </AccordionContent>
        </AccordionItem>

        <AccordionItem
          value="landmarks"
          data-testid="panel-section-landmarks"
          className={cn(
            "landmarks-panel-section",
            sectionOpen("landmarks") && "landmarks-panel-section--open",
          )}
        >
          <div className="flex items-center">
            <AccordionTrigger
              className="flex-1"
              aria-label={sectionOpen("landmarks") ? "Collapse Landmarks" : "Expand Landmarks"}
            >
              <span className="landmarks-panel-section-header__label">Landmarks</span>
              {landmarkPin && !sectionOpen("landmarks") ? <SectionPin pin={landmarkPin} /> : null}
            </AccordionTrigger>
            <SparkleButton
              on={grouping}
              onToggle={() => {
                const next = !grouping;
                setGrouping(next);
                setPseudospaceOrder([]);
                if (!next) lm.setPseudospace(null);
              }}
            />
          </div>
          <AccordionContent className="landmarks-panel-section__scroll overflow-y-auto">
            {grouping ? (
              <PseudospaceGroup
                lm={lm}
                engine={engine}
                order={pseudospaceOrder}
                onOrder={setPseudospaceOrder}
                selectedKind={selected_kind}
                selectedIndex={selected_index}
              />
            ) : landmarks.length ? (
              <ItemGroup>
                {landmarks.map((lmItem, i) => {
                  const color = landmarkColor(lmItem, i);
                  return (
                    <LayerItem
                      key={`${lmItem.id}-${i}`}
                      testId="landmark-row"
                      active={selected_kind === "landmark" && selected_index === i}
                      color={color}
                      swatchVariant="solid"
                      label={String(lmItem.id)}
                      hidden={!!lmItem.hidden}
                      onSelect={() =>
                        typeof lmItem.size_um === "number" && onFocusEntry
                          ? onFocusEntry(i)
                          : lm.select("landmark", i)
                      }
                      onRename={(next) => lm.renameLandmark(i, next)}
                      onToggleHidden={() => lm.toggleLandmarkHidden(i)}
                      onDelete={() => lm.deleteLandmark(i)}
                    />
                  );
                })}
              </ItemGroup>
            ) : (
              <FieldDescription>No landmarks yet.</FieldDescription>
            )}
          </AccordionContent>
        </AccordionItem>

        <AccordionItem
          value="layers"
          data-testid="panel-section-layers"
          className={cn(
            "landmarks-panel-section",
            sectionOpen("layers") && "landmarks-panel-section--open",
          )}
        >
          <AccordionTrigger
            aria-label={`${sectionOpen("layers") ? "Collapse" : "Expand"} ${displayLabel}`}
          >
            <span className="landmarks-panel-section-header__label">{displayLabel}</span>
          </AccordionTrigger>
          <AccordionContent className="landmarks-panel-section__scroll overflow-y-auto">
            <LayersStackSection lm={lm} volumeLook={stacked} />
          </AccordionContent>
        </AccordionItem>
      </Accordion>
    </div>
  );
}
