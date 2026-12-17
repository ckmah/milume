import { Combobox as ComboboxBase } from "@base-ui/react";
import { useVirtualizer, type Virtualizer } from "@tanstack/react-virtual";
import { InfoIcon, XIcon } from "lucide-react";
import { useCallback, useMemo, useRef, useState, type RefObject } from "react";
import { flushSync } from "react-dom";

import { Button } from "@/components/ui/button";
import { PanelRow } from "./primitives";
import {
  Combobox,
  ComboboxChip,
  ComboboxChips,
  ComboboxChipsInput,
  ComboboxContent,
  ComboboxEmpty,
  ComboboxItem,
  ComboboxList,
  ComboboxValue,
  useComboboxAnchor,
} from "@/components/ui/combobox";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { TooltipProvider } from "@/components/ui/tooltip";
import { cn } from "@/lib/utils";

import { GENE_AGGREGATES, type GeneAggregate } from "../gene-store.js";
import { GENE_COLORS, MAX_ACTIVE_GENES, geneColor } from "../helpers";
import type { LandmarksModel } from "../use-landmarks-model";
import { colorSignal } from "./coloring";
import { CHIP_CLASS, ChromeTooltip, ColorSwatch } from "./primitives";
import { MUTED_CONTROL } from "./sections";
import { useWidgetPortalContainer } from "./use-widget-portal";

function ScaleInfoTip({ label }: { label: string }) {
  return (
    <ChromeTooltip label={label}>
      <Button
        type="button"
        variant="ghost"
        size="icon-xs"
        className="size-5 text-foreground/55 hover:bg-transparent hover:text-foreground"
        aria-label={label}
        onClick={(e) => e.preventDefault()}
      >
        <InfoIcon />
      </Button>
    </ChromeTooltip>
  );
}

function geneSwatch(index: number, count: number): string | undefined {
  return index < 0 ? undefined : geneColor(index, count);
}

function GeneQueryName({ name, query }: { name: string; query: string }) {
  const q = query.trim();
  const index = q ? name.toLocaleLowerCase().indexOf(q.toLocaleLowerCase()) : -1;
  if (index < 0) return name;
  return (
    <>
      {name.slice(0, index)}
      <span className="tact-gene-hit">{name.slice(index, index + q.length)}</span>
      {name.slice(index + q.length)}
    </>
  );
}

const AGGREGATE_LABEL: Record<GeneAggregate, string> = { mean: "Mean", median: "Median", max: "Max" };

/** Forces Base UI to run `filter` instead of showing the first `limit` items on an empty query. */
const GENE_PICKER_EMPTY_QUERY_SENTINEL = "\u0000";

function geneMatchesPickerQuery(item: string, query: string): boolean {
  const q = query.trim();
  if (!q) return false;
  return item.toLocaleLowerCase().includes(q.toLocaleLowerCase());
}

/** 4+ genes: pick how the selected genes' normalized values combine per cell. */
export function GenesAggregateControl({ lm }: { lm: LandmarksModel }) {
  const count = lm.active_genes?.length || 0;
  if (count <= GENE_COLORS.length) return null;
  return (
    <div className="flex flex-col gap-1 text-xs text-foreground" data-testid="genes-aggregate">
      <Label className="text-xs font-normal">Combine {count} genes</Label>
      <ToggleGroup
        size="sm"
        spacing={1}
        aria-label="Combine selected genes"
        className="w-full gap-0.5"
        value={[lm.genes.aggregate]}
        onValueChange={(next) => {
          const picked = next[0];
          if (picked) lm.setGeneAggregate(picked as GeneAggregate);
        }}
      >
        {GENE_AGGREGATES.map((mode) => (
          <ToggleGroupItem
            key={mode}
            value={mode}
            role="radio"
            aria-checked={lm.genes.aggregate === mode}
            data-state={lm.genes.aggregate === mode ? "on" : "off"}
            className="h-6 flex-1 px-2 text-[11px]"
            data-testid={`genes-aggregate-${mode}`}
          >
            {AGGREGATE_LABEL[mode]}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
    </div>
  );
}

/** Loading / failure line for genes still arriving from the kernel. */
export function GenesLoadStatus({ lm }: { lm: LandmarksModel }) {
  const selected = lm.active_genes || [];
  const pending = lm.genes.pending().filter((n) => selected.includes(n));
  const failed = selected.filter((n) => lm.genes.error(n));
  if (!pending.length && !failed.length) return null;
  return (
    <p className="text-[11px] text-muted-foreground" data-testid="genes-load-status" role="status">
      {pending.length ? `Loading ${pending.length === 1 ? pending[0] : `${pending.length} genes`}…` : null}
      {failed.length ? ` Couldn't load ${failed.join(", ")}: ${lm.genes.error(failed[0]!)}` : null}
    </p>
  );
}

export function GenesScaleToggles({ lm }: { lm: LandmarksModel }) {
  const {
    active_genes,
    gene_scale_mode,
    gene_log1p,
    gene_expression_logged,
  } = lm;
  if (colorSignal(lm) !== "genes" || !(active_genes?.length || 0)) return null;

  return (
    <TooltipProvider delay={80}>
      <div className="flex flex-col gap-0">
        <PanelRow
          className="landmarks-layer-row text-xs text-foreground"
          end={
            <Switch
              size="sm"
              checked={gene_scale_mode === "shared"}
              onCheckedChange={(on) =>
                lm.setGeneScaleMode(on ? "shared" : "independent")
              }
            />
          }
        >
          <span className="inline-flex min-w-0 items-center gap-0.5">
            Shared scale
            <ScaleInfoTip label="Max of selected genes" />
          </span>
        </PanelRow>
        <PanelRow
          className="landmarks-layer-row text-xs text-foreground"
          end={
            <Switch
              size="sm"
              checked={!!gene_log1p}
              disabled={!!gene_expression_logged}
              onCheckedChange={(on) => {
                if (!gene_expression_logged) lm.setGeneLog1p(on);
              }}
            />
          }
        >
          <span className="inline-flex min-w-0 items-center gap-0.5">
            Log scale
            <ScaleInfoTip label="Compress high expression" />
          </span>
        </PanelRow>
      </div>
    </TooltipProvider>
  );
}

const GENE_PICKER_ROW_PX = 28;

type GeneVirtualizer = Virtualizer<HTMLDivElement, Element>;

function GeneVirtualList({
  selected,
  query,
  atMax,
  virtualizerRef,
}: {
  selected: string[];
  query: string;
  atMax: boolean;
  virtualizerRef: RefObject<GeneVirtualizer | null>;
}) {
  const filteredItems = ComboboxBase.useFilteredItems<string>();
  const scrollElementRef = useRef<HTMLDivElement | null>(null);
  const virtualizer = useVirtualizer({
    count: filteredItems.length,
    getScrollElement: () => scrollElementRef.current,
    estimateSize: () => GENE_PICKER_ROW_PX,
    overscan: 20,
  });
  virtualizerRef.current = virtualizer;

  const handleScrollElementRef = useCallback(
    (element: HTMLDivElement | null) => {
      scrollElementRef.current = element;
      if (element) virtualizer.measure();
    },
    [virtualizer],
  );

  if (!filteredItems.length) return null;

  const totalSize = virtualizer.getTotalSize();
  return (
    <div
      role="presentation"
      ref={handleScrollElementRef}
      className="max-h-[min(18rem,var(--available-height))] overflow-y-auto"
    >
      <div role="presentation" className="relative w-full" style={{ height: totalSize }}>
        {virtualizer.getVirtualItems().map((virtualItem) => {
          const name = filteredItems[virtualItem.index];
          if (!name) return null;
          const selIdx = selected.indexOf(name);
          const disabled = atMax && selIdx < 0;
          return (
            <ComboboxItem
              key={virtualItem.key}
              index={virtualItem.index}
              value={name}
              disabled={disabled}
              className="absolute top-0 left-0 w-full py-1 text-xs"
              aria-setsize={filteredItems.length}
              aria-posinset={virtualItem.index + 1}
              style={{
                height: virtualItem.size,
                transform: `translateY(${virtualItem.start}px)`,
              }}
            >
              <ColorSwatch color={geneSwatch(selIdx, selected.length)} />
              <span className="min-w-0 truncate">
                <GeneQueryName name={name} query={query} />
              </span>
            </ComboboxItem>
          );
        })}
      </div>
    </div>
  );
}

export function GenesCombobox({ lm }: { lm: LandmarksModel }) {
  const { gene_names, active_genes } = lm;
  const names = useMemo(() => gene_names.map((g) => g.name), [gene_names]);
  const selected = active_genes || [];
  const atMax = selected.length >= MAX_ACTIVE_GENES;
  const [wrapRef] = useWidgetPortalContainer();
  const anchor = useComboboxAnchor();
  const virtualizerRef = useRef<GeneVirtualizer | null>(null);
  const [inputValue, setInputValue] = useState("");
  const trimmedInput = inputValue.trim();
  const searchFirstFilterQuery =
    trimmedInput === "" ? GENE_PICKER_EMPTY_QUERY_SENTINEL : undefined;

  return (
    <div ref={wrapRef} className="flex min-w-0 flex-col gap-2">
      <div className="flex items-center justify-between gap-2 text-xs font-medium text-foreground">
        <span data-testid="genes-selection-meta">
          {selected.length} gene{selected.length === 1 ? "" : "s"} · max {MAX_ACTIVE_GENES}
        </span>
        {selected.length ? (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-auto px-1 text-xs font-medium text-foreground/75 hover:text-foreground"
            onClick={() => lm.setActiveGenes([])}
          >
            Clear
          </Button>
        ) : null}
      </div>
      <Combobox
        items={names}
        inputValue={inputValue}
        filter={geneMatchesPickerQuery}
        virtualized
        {...(searchFirstFilterQuery !== undefined
          ? { filterQuery: searchFirstFilterQuery }
          : {})}
        onInputValueChange={(value) => {
          flushSync(() => setInputValue(String(value ?? "")));
        }}
        onItemHighlighted={(item, { reason, index }) => {
          const virtualizer = virtualizerRef.current;
          if (!item || !virtualizer) return;
          const isStart = index === 0;
          const isEnd = index === virtualizer.options.count - 1;
          const shouldScroll =
            reason === "none" || (reason === "keyboard" && (isStart || isEnd));
          if (shouldScroll) {
            queueMicrotask(() => {
              virtualizer.scrollToIndex(index, { align: isEnd ? "start" : "end" });
            });
          }
        }}
        autoHighlight
        multiple
        value={selected}
        onValueChange={(next, details) => {
          // Base UI clears a multi-select on Escape when the popup is closed (#252).
          // Escape should only ever close the popup; × and chip removal clear genes.
          if (details.reason === "escape-key") {
            details.cancel();
            return;
          }
          const arr = Array.isArray(next) ? next.map(String) : [];
          lm.setActiveGenes(arr.slice(0, MAX_ACTIVE_GENES));
        }}
      >
        <div className="relative">
          <ComboboxChips
            ref={anchor}
            className={cn(
              MUTED_CONTROL,
              "min-w-0 w-full flex-wrap px-1.5 py-1",
              selected.length > 0 && "pr-8",
            )}
          >
            <ComboboxValue>
              {selected.map((name, i) => (
                <ComboboxChip key={name} className={cn(CHIP_CLASS, "max-w-full gap-1 truncate text-[11px]")}>
                  <ColorSwatch color={geneSwatch(i, selected.length)} />
                  {name}
                </ComboboxChip>
              ))}
            </ComboboxValue>
            <ComboboxChipsInput
              placeholder={selected.length ? "" : "Select genes"}
              className="min-w-12 max-w-full text-[11px]"
            />
          </ComboboxChips>
          {selected.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon-xs"
              className="absolute top-1 right-1"
              aria-label="Clear genes"
              data-slot="combobox-clear"
              onClick={() => lm.setActiveGenes([])}
            >
              <XIcon />
            </Button>
          ) : null}
        </div>
        <ComboboxContent anchor={anchor} className="text-xs">
          <ComboboxEmpty className="text-xs">No genes found.</ComboboxEmpty>
          <ComboboxList>
            <GeneVirtualList
              selected={selected}
              query={trimmedInput}
              atMax={atMax}
              virtualizerRef={virtualizerRef}
            />
          </ComboboxList>
        </ComboboxContent>
      </Combobox>
      <GenesLoadStatus lm={lm} />
      <GenesAggregateControl lm={lm} />
      <GenesScaleToggles lm={lm} />
    </div>
  );
}
