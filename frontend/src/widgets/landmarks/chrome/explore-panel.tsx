import { useEffect, useState } from "react";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { Card, CardContent } from "@/components/ui/card";
import { Field, FieldDescription, FieldLabel } from "@/components/ui/field";
import { ItemGroup } from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { cn } from "@/lib/utils";

import type { CategoryColumn } from "../helpers";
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
import { GenesCombobox } from "./genes-legend";
import { LayerItem } from "./layer-item";
import {
  EMBEDDED_PANEL,
  FLOAT_PANEL,
  FLOAT_PANEL_CLIP,
  PANEL_INSET,
  PANEL_INSET_Y,
  PANEL_SCROLL,
  STACK_GAP_SM,
} from "./sections";
import { isTypeRowActive } from "../type-focus";

const AVATAR_MAX = 5;

export function SubcategoryAvatars({ col }: { col: CategoryColumn }) {
  const labels = col.labels || [];
  const palette = col.palette || [];
  const shown = labels.slice(0, AVATAR_MAX);
  const extra = labels.length - shown.length;
  return (
    <span className="inline-flex shrink-0 items-center justify-end" aria-hidden>
      {shown.map((label, i) => (
        <span
          key={`${col.name}-${label}`}
          title={label}
          className="landmarks-subcat-avatar size-2.5 ring-1 ring-background"
          style={{
            background:
              palette[i % Math.max(palette.length, 1)] ||
              "var(--muted-foreground)",
            marginLeft: i === 0 ? 0 : -1,
          }}
        />
      ))}
      {extra > 0 ? (
        <span className="ml-0.5 font-medium text-foreground/75 landmarks__legend-overflow">
          +{extra}
        </span>
      ) : null}
    </span>
  );
}

export function EmbeddingCombobox({ lm }: { lm: LandmarksModel }) {
  const keys = lm.raster_embedding_keys || [];
  const value = lm.raster_embedding_key || keys[0] || "";

  if (!keys.length) {
    return (
      <FieldDescription>
        No embeddings in <code className="text-xs">obsm</code>. Compute
        PCA (or another embedding) in the notebook.
      </FieldDescription>
    );
  }

  return (
    <Field>
      <FieldLabel>Embedding</FieldLabel>
      <Select
        value={value || null}
        onValueChange={(next) => {
          if (typeof next === "string" && next) lm.setRasterEmbeddingKey(next);
        }}
      >
        <SelectTrigger className="w-full" aria-label="Embedding key">
          <SelectValue placeholder="Select embedding" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {keys.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}

export function NumericObsCombobox({ lm }: { lm: LandmarksModel }) {
  const listed = lm._numeric_obs_columns || [];
  const fallback =
    lm.color_mode === "obs" && (lm.color || lm.legend_title)
      ? [lm.color || lm.legend_title]
      : [];
  const keys = listed.length ? listed : fallback;
  const value = lm.color || lm.legend_title || keys[0] || "";

  if (!keys.length) {
    return (
      <FieldDescription>
        No numeric <code className="text-xs">obs</code> columns synced yet. Assign{" "}
        <code className="text-xs">w.color</code> to a numeric column in the notebook.
      </FieldDescription>
    );
  }

  return (
    <Field data-testid="numeric-obs-combobox">
      <FieldLabel>
        obs column{" "}
        <span className="font-normal text-muted-foreground">
          {listed.length ? `${listed.length} available` : "1 active"}
        </span>
      </FieldLabel>
      <Select
        value={value || null}
        onValueChange={(next) => {
          if (typeof next === "string" && next) lm.setColor(next);
        }}
      >
        <SelectTrigger className="w-full" aria-label="Numeric obs column">
          <SelectValue placeholder="Select numeric column" />
        </SelectTrigger>
        <SelectContent>
          <SelectGroup>
            {keys.map((name) => (
              <SelectItem key={name} value={name}>
                {name}
              </SelectItem>
            ))}
          </SelectGroup>
        </SelectContent>
      </Select>
    </Field>
  );
}

export function CategoriesControls({
  lm,
  signal,
}: {
  lm: LandmarksModel;
  signal: ColorSignal;
}) {
  const {
    category_columns,
    active_category,
    selected_kind,
    selected_index,
    selected_type_indices,
  } = lm;
  const rasterOn = (lm.render_mode || "points") === "raster";
  const [openCats, setOpenCats] = useState<string[]>([]);

  if (!category_columns.length) {
    return (
      <FieldDescription>
        No category columns loaded on this AnnData.
      </FieldDescription>
    );
  }

  if (rasterOn) {
    return (
      <RadioGroup
        value={active_category || ""}
        onValueChange={(name) => {
          const col = category_columns.find((c) => c.name === name);
          if (!col) return;
          lm.setActiveCategory(col);
          lm.select("", -1);
        }}
        className="flex flex-col gap-0"
        aria-label="Category"
        data-testid="explore-category-radios"
      >
        {category_columns.map((col: CategoryColumn) => {
          const id = `cat-radio-${col.name}`;
          const selected = col.name === active_category;
          const unique = (col.labels || []).length;
          return (
            <Label key={col.name} htmlFor={id} className="block">
              <div
                data-testid="category-row"
                className={cn("flex items-center gap-2", selected && "bg-muted")}
              >
                <RadioGroupItem value={col.name} id={id} />
                <span className="min-w-0 flex-1 truncate" data-testid="category-name">
                  {col.name}
                </span>
                <span className="landmarks-panel-count" title="Unique subcategories">
                  ({unique})
                </span>
                <SubcategoryAvatars col={col} />
              </div>
            </Label>
          );
        })}
      </RadioGroup>
    );
  }

  return (
    <Accordion
      className="rounded-none border-0"
      value={openCats}
      onValueChange={(next) => setOpenCats(next as string[])}
    >
      {category_columns.map((col: CategoryColumn) => {
        const isShown = signal === "categories" && col.name === active_category;
        const catOpen = openCats.includes(col.name);
        return (
          <AccordionItem key={col.name} value={col.name}>
            <AccordionTrigger
              data-testid="category-row"
              aria-label={catOpen ? `Collapse ${col.name}` : `Expand ${col.name}`}
            >
              <span
                className={cn("min-w-0 flex-1 truncate", isShown && "font-medium")}
                data-testid="category-name"
                onClick={() => {
                  lm.setActiveCategory(col);
                  lm.select("", -1);
                }}
              >
                {col.name}
              </span>
              <span className="landmarks-panel-count" title="Unique subcategories">
                ({(col.labels || []).length})
              </span>
              <SubcategoryAvatars col={col} />
            </AccordionTrigger>
            <AccordionContent>
              <ItemGroup>
                {(col.labels || []).map((label, i) => (
                  <LayerItem
                    key={`${col.name}-${label}`}
                    active={isTypeRowActive(i, {
                      selected_kind,
                      selected_index,
                      selected_type_indices,
                      active_category,
                      columnName: col.name,
                    })}
                    color={
                      (col.palette || [])[
                        i % Math.max((col.palette || []).length, 1)
                      ]
                    }
                    label={label}
                    onSelect={(e) => lm.selectType(col, i, e)}
                  />
                ))}
              </ItemGroup>
            </AccordionContent>
          </AccordionItem>
        );
      })}
    </Accordion>
  );
}

export function ExplorePanel({
  lm,
  embedded = false,
}: {
  lm: LandmarksModel;
  embedded?: boolean;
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

  const body = (
    <div className="flex flex-col gap-2.5">
      <Tabs
        value={colorBy}
        onValueChange={onColorBy}
        className={STACK_GAP_SM}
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
        <span className="sr-only" data-testid="explore-coloring-by">
          {detail}
        </span>

        <div data-testid="explore-color-controls">
          <TabsContent value="categories">
            <CategoriesControls lm={lm} signal={colorBy} />
          </TabsContent>
          <TabsContent value="numeric">
            <NumericObsCombobox lm={lm} />
          </TabsContent>
          <TabsContent value="genes">
            {lm.gene_names.length ? (
              <GenesCombobox lm={lm} />
            ) : (
              <FieldDescription>
                No genes loaded. Pass genes=… to LandmarksWidget (default: all
                var names) or call set_expression.
              </FieldDescription>
            )}
          </TabsContent>
          <TabsContent value="embedding">
            <div className={STACK_GAP_SM}>
              <EmbeddingCombobox lm={lm} />
            </div>
          </TabsContent>
        </div>
      </Tabs>
    </div>
  );

  if (embedded) {
    return (
      <div
        className={cn("landmarks__explore-panel", EMBEDDED_PANEL)}
        data-testid="explore-panel"
      >
        <div className={cn(PANEL_SCROLL, "min-w-0 overflow-x-hidden", PANEL_INSET, PANEL_INSET_Y)}>
          {body}
        </div>
      </div>
    );
  }

  return (
    <div className="landmarks__explore-panel">
      <Card className={FLOAT_PANEL} data-testid="explore-panel">
        <div className={FLOAT_PANEL_CLIP}>
          <CardContent
            className={cn(PANEL_SCROLL, "min-w-0 overflow-x-hidden", PANEL_INSET, PANEL_INSET_Y)}
          >
            {body}
          </CardContent>
        </div>
      </Card>
    </div>
  );
}
