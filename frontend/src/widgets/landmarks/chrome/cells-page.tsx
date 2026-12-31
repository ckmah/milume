import { useEffect, useMemo, useState } from "react";

import { FieldDescription } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { ItemGroup } from "@/components/ui/item";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";

import type { EngineHandle } from "../engine";
import type { CategoryColumn } from "../helpers";
import { isTypeRowActive } from "../type-focus";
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
import { EmbeddingCombobox, NumericObsCombobox } from "./explore-panel";
import { GenesCombobox } from "./genes-legend";
import { InfoPanel, useHoverTypeIndex } from "./info-panel";
import { compositionSlices, resolvePointMask } from "./info-stats";
import { LayerItem } from "./layer-item";
import { RasterSection } from "./raster-section";

const KINDS: { value: ColorSignal; label: string; activate: (lm: LandmarksModel) => void }[] = [
  { value: "categories", label: "Category", activate: activateCategories },
  { value: "numeric", label: "Number", activate: activateNumeric },
  { value: "genes", label: "Genes", activate: activateGenes },
  { value: "embedding", label: "Embedding", activate: activateEmbedding },
];
/** Past this many the bar is noise: the rest is one neutral remainder. */
const BAR_SLICES = 7;
/** A longer list gets a filter. */
const FILTER_FROM = 13;

function share(count: number, total: number) {
  if (!total || !count) return "0%";
  const pct = (100 * count) / total;
  return pct < 0.1 ? "<0.1%" : `${pct.toFixed(1)}%`;
}

/** The active column as one list: color, name and share of the cells in scope. */
function CategoryShares({ lm, engine, column }: { lm: LandmarksModel; engine: EngineHandle | null; column: CategoryColumn }) {
  const [query, setQuery] = useState("");
  const { selected_kind, selected_index, selected_type_indices, selections, points_data, category_codes, category_columns } = lm;
  const n = useMemo(() => (points_data ? Math.floor(atob(points_data).length / 16) : 0), [points_data]);
  const hover = useHoverTypeIndex(lm, engine, n);
  const inSelection = selected_kind === "selection" && selected_index >= 0;

  const counts = useMemo(() => {
    const mask = resolvePointMask({
      n,
      selectedKind: selected_kind || "",
      selectedIndex: selected_index,
      selectedTypeIndices: selected_type_indices || [],
      selections: selections || [],
      pointsDataB64: points_data || "",
      categoryCodesB64: category_codes || "",
      categoryColumns: category_columns,
      activeCategory: column.name,
      xBounds: lm.x_bounds || [],
      yBounds: lm.y_bounds || [],
      // A picked category keeps the whole column's shares; a selection narrows them.
      filterByType: selected_kind === "selection",
    });
    const slices = compositionSlices({ n, mask, categoryCodesB64: category_codes || "", categoryColumns: category_columns, activeCategory: column.name });
    return new Map(slices.map((s) => [s.key, s.value]));
  }, [n, selected_kind, selected_index, selected_type_indices, selections, points_data, category_codes, category_columns, column.name, lm.x_bounds, lm.y_bounds]);

  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const labels = column.labels || [];
  const color = (i: number) => (column.palette || [])[i % Math.max((column.palette || []).length, 1)];
  const rows = labels
    .map((label, i) => ({ label, i, count: counts.get(`c${i}`) ?? 0 }))
    .filter((r) => r.label.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <div className="flex flex-col gap-2" data-testid="category-shares">
      <p className="m-0 text-xs text-muted-foreground" data-testid="info-context-row">
        {inSelection ? `${total.toLocaleString()} selected cells` : `All ${total.toLocaleString()} cells`}
      </p>
      <div className="landmarks-share-bar" aria-hidden>
        {labels.slice(0, BAR_SLICES).map((label, i) => (
          <span key={label} style={{ width: `${total ? (100 * (counts.get(`c${i}`) ?? 0)) / total : 0}%`, background: color(i) }} />
        ))}
        {labels.length > BAR_SLICES ? <span className="landmarks-share-bar__rest" /> : null}
      </div>
      {labels.length >= FILTER_FROM ? (
        <Input
          aria-label="Filter categories"
          value={query}
          placeholder={`Filter ${labels.length} categories`}
          onChange={(event) => setQuery(event.target.value)}
        />
      ) : null}
      <ItemGroup className="gap-0!">
        {rows.map(({ label, i, count }) => (
          <LayerItem
            key={`${column.name}-${label}`}
            testId="category-share-row"
            active={
              hover === i ||
              isTypeRowActive(i, {
                selected_kind,
                selected_index,
                selected_type_indices,
                active_category: column.name,
                columnName: column.name,
              })
            }
            color={color(i)}
            label={label}
            title={`${label} · ${count.toLocaleString()} cells`}
            meta={share(count, total)}
            onSelect={(event) => lm.selectType(column, i, event)}
          />
        ))}
      </ItemGroup>
      {rows.length ? null : <FieldDescription>No category matches.</FieldDescription>}
    </div>
  );
}

/** Color by and the summary of what it shows, on one page. */
export function CellsPage({ lm, engine = null }: { lm: LandmarksModel; engine?: EngineHandle | null }) {
  const modelSignal = colorSignal(lm);
  const [kind, setKind] = useState<ColorSignal>(modelSignal);
  useEffect(() => setKind(modelSignal), [modelSignal]);

  const columns = lm.category_columns || [];
  const kinds = columns.length ? KINDS : KINDS.filter((k) => k.value !== "categories");
  const column = columns.find((c) => c.name === lm.active_category) ?? columns[0];

  return (
    <div className="landmarks__explore-panel flex h-full min-h-0 flex-col" data-testid="explore-panel">
      <ScrollArea className="min-h-0 min-w-0 flex-1">
        <div className="landmarks-shell__body" data-testid="explore-color-by">
          <Select
            value={kind}
            items={kinds.map(({ value, label }) => ({ value, label }))}
            onValueChange={(next) => {
              const picked = kinds.find((k) => k.value === next);
              if (!picked) return;
              setKind(picked.value);
              picked.activate(lm);
            }}
          >
            <SelectTrigger className="w-full" aria-label="Color by">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {kinds.map(({ value, label }) => (
                <SelectItem key={value} value={value}>
                  {label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          <span className="sr-only" data-testid="explore-coloring-by">
            {colorSignalDetail(lm, kind)}
          </span>
          <RasterSection lm={lm} />
          <div className="flex flex-col gap-2" data-testid="explore-color-controls">
            {kind === "categories" && column ? (
              <>
                {columns.length > 1 ? (
                  <Select
                    value={column.name}
                    onValueChange={(name) => {
                      const next = columns.find((c) => c.name === name);
                      if (!next) return;
                      lm.setActiveCategory(next);
                      lm.select("", -1);
                    }}
                  >
                    <SelectTrigger className="w-full" aria-label="Category column">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {columns.map((c) => (
                        <SelectItem key={c.name} value={c.name}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : null}
                <CategoryShares key={column.name} lm={lm} engine={engine} column={column} />
              </>
            ) : (
              <>
                {kind === "numeric" ? <NumericObsCombobox lm={lm} /> : null}
                {kind === "embedding" ? <EmbeddingCombobox lm={lm} /> : null}
                {kind === "genes" ? (
                  lm.gene_names.length ? (
                    <GenesCombobox lm={lm} />
                  ) : (
                    <FieldDescription>
                      No genes loaded. Pass genes=… to LandmarksWidget (default: all var names) or call set_expression.
                    </FieldDescription>
                  )
                ) : null}
                <InfoPanel lm={lm} engine={engine} embedded bare named={false} />
              </>
            )}
          </div>
        </div>
      </ScrollArea>
    </div>
  );
}
