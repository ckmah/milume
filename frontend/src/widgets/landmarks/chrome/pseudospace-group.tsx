import { useEffect } from "react";
import { SparklesIcon } from "lucide-react";

import { Button } from "@/components/ui/button";
import { ItemGroup } from "@/components/ui/item";
import { cn } from "@/lib/utils";

import { decodeF32Base64 } from "../binary";
import type { EngineHandle } from "../engine";
import { landmarkColor, type LandmarkItem } from "../helpers";
import {
  centroid,
  pseudospaceField,
  pseudospaceRgb,
  pseudospaceTraitValues,
  type Geom,
  type GeomKind,
} from "../pseudospace";
import type { LandmarksModel } from "../use-landmarks-model";
import { LayerItem } from "./layer-item";
import { chromeHitOnClass } from "./toolbar-chrome";

function kindOf(type: string): GeomKind {
  if (type === "line" || type === "spline" || type === "shape" || type === "point") return type;
  return "point";
}

function geomOf(item: LandmarkItem): Geom {
  const vertices = (item.vertices ?? []).map((v) => ({ x: Number(v[0]) || 0, y: Number(v[1]) || 0 }));
  return { id: String(item.id), kind: kindOf(String(item.type)), vertices };
}

function cellsOf(lm: LandmarksModel) {
  const raw = decodeF32Base64(lm.points_data || "");
  const [xMin, xMax] = lm.x_bounds ?? [];
  const [yMin, yMax] = lm.y_bounds ?? [];
  if (xMin == null || xMax == null || yMin == null || yMax == null) return [];
  const n = Math.floor(raw.length / 4);
  const cells = new Array(n);
  for (let i = 0; i < n; i++) {
    const o = i * 4;
    cells[i] = {
      x: xMin + ((raw[o]! + 1) / 2) * (xMax - xMin),
      y: yMin + ((raw[o + 1]! + 1) / 2) * (yMax - yMin),
    };
  }
  return cells;
}

export function SparkleButton({ on, onToggle }: { on: boolean; onToggle: () => void }) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon-xs"
      aria-pressed={on}
      aria-label={on ? "Turn pseudospace off" : "Group landmarks into a pseudospace"}
      data-testid="pseudospace-sparkle"
      className={cn(on && chromeHitOnClass)}
      onClick={(event) => {
        event.stopPropagation();
        onToggle();
      }}
    >
      <SparklesIcon />
    </Button>
  );
}

function moveId(order: readonly string[], id: string, dir: -1 | 1) {
  const index = order.indexOf(id);
  const next = index + dir;
  if (index < 0 || next < 0 || next >= order.length) return [...order];
  const copy = [...order];
  const [item] = copy.splice(index, 1);
  if (!item) return [...order];
  copy.splice(next, 0, item);
  return copy;
}

export function PseudospaceGroup({
  lm,
  engine,
  order,
  onOrder,
  selectedKind,
  selectedIndex,
}: {
  lm: LandmarksModel;
  engine: EngineHandle | null;
  order: readonly string[];
  onOrder: (next: string[]) => void;
  menuContainer?: HTMLElement | null;
  selectedKind: string;
  selectedIndex: number;
}) {
  useEffect(() => {
    const ids = new Set(lm.landmarks.map((item) => String(item.id)));
    const next = order.filter((id) => ids.has(id));
    if (next.length !== order.length) onOrder(next);
  }, [lm.landmarks, onOrder, order]);

  useEffect(() => {
    if (!engine) return;
    const byId = new Map(lm.landmarks.map((item) => [String(item.id), item]));
    const ordered = order.map((id) => byId.get(id)).filter((item): item is LandmarkItem => item != null).map(geomOf);
    const clear = () => {
      engine.setPseudospacePaint(null);
    };
    const cells = cellsOf(lm);
    const field = ordered.length < 2 ? null : pseudospaceField(cells, ordered);
    lm.setPseudospace(pseudospaceTraitValues(field));
    if (field) {
      const dark = document.documentElement.classList.contains("dark");
      const colors = new Uint8Array(cells.length * 4);
      for (let i = 0; i < cells.length; i++) {
        const value = field.values[i] ?? Number.NaN;
        const rgb = pseudospaceRgb(value, field.valueMax, dark);
        const o = i * 4;
        colors[o] = rgb[0];
        colors[o + 1] = rgb[1];
        colors[o + 2] = rgb[2];
        colors[o + 3] = 255;
      }
      const badges = ordered.map((geom, index) => {
        const at = centroid(geom);
        return {
          x: at.x,
          y: at.y,
          text: String(index + 1),
        };
      });
      engine.setPseudospacePaint({ colors, badges });
    } else {
      clear();
    }
    return clear;
  }, [engine, lm, order]);

  const grouped = new Set(order);
  const byId = new Map(lm.landmarks.map((item, index) => [String(item.id), { item, index }] as const));
  const outside = lm.landmarks
    .map((item) => String(item.id))
    .filter((id) => !grouped.has(id));

  const row = (id: string, groupIndex: number | null) => {
    const entry = byId.get(id);
    if (!entry) return null;
    const { item, index } = entry;
    const inGroup = groupIndex != null;
    return (
      <div
        key={id}
        data-pseudospace-slot=""
        data-pseudospace-id={id}
        data-pseudospace-index={inGroup ? String(groupIndex) : undefined}
      >
        <LayerItem
          testId={inGroup ? `pseudospace-row-${id}` : undefined}
          active={selectedKind === "landmark" && selectedIndex === index}
          color={landmarkColor(item, index)}
          label={String(item.id)}
          hidden={!!item.hidden}
          groupIndex={groupIndex ?? undefined}
          onSelect={() => lm.select("landmark", index)}
          onRename={(next) => lm.renameLandmark(index, next)}
          onToggleHidden={() => lm.toggleLandmarkHidden(index)}
          onDelete={() => lm.deleteLandmark(index)}
          onMoveUp={inGroup && groupIndex > 0 ? () => onOrder(moveId(order, id, -1)) : undefined}
          onMoveDown={
            inGroup && groupIndex < order.length - 1 ? () => onOrder(moveId(order, id, 1)) : undefined
          }
          onAddToGroup={inGroup ? undefined : () => onOrder([...order, id])}
          onRemoveFromGroup={inGroup ? () => onOrder(order.filter((itemId) => itemId !== id)) : undefined}
        />
      </div>
    );
  };

  return (
    <div className="landmarks-pseudospace">
      <div
        className={cn("pseudospace-group", !order.length && "pseudospace-group--empty")}
        data-testid="pseudospace-group"
      >
        <p className="m-0 text-xs font-medium">Pseudospace</p>
        {order.length ? (
          <ItemGroup>{order.map((id, index) => row(id, index))}</ItemGroup>
        ) : (
          <p className="pseudospace-note pseudospace-note--empty text-xs">
            Add landmarks from the row menu
          </p>
        )}
      </div>
      <div className="pseudospace-outside" data-testid="pseudospace-outside">
        <ItemGroup>{outside.map((id) => row(id, null))}</ItemGroup>
      </div>
    </div>
  );
}
