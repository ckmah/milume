import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Progress } from "@/components/ui/progress";

import type { CompositionSlice } from "./info-stats";

function typeIndexFromSliceKey(key: string): number | null {
  const match = /^c(\d+)$/.exec(key);
  if (!match) return null;
  const n = Number(match[1]);
  return Number.isFinite(n) ? n : null;
}

function CompositionTable({
  slices,
  activeTypeIndex,
  testId,
}: {
  slices: CompositionSlice[];
  activeTypeIndex?: number | null;
  testId: string;
}) {
  const total = slices.reduce((acc, slice) => acc + slice.value, 0);
  if (!total) return null;
  return (
    <Table data-testid={testId}>
      <TableHeader>
        <TableRow>
          <TableHead>Category</TableHead>
          <TableHead>Cells</TableHead>
          <TableHead className="w-full">Share</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {slices.map((slice) => {
          const pct = total ? (slice.value / total) * 100 : 0;
          const typeIdx = typeIndexFromSliceKey(slice.key);
          const active =
            activeTypeIndex != null && typeIdx != null && typeIdx === activeTypeIndex;
          return (
            <TableRow key={slice.key} data-state={active ? "selected" : undefined}>
              <TableCell>
                <span className="inline-flex items-center gap-2">
                  <span
                    className="size-2.5 shrink-0 rounded-sm"
                    style={{ background: slice.fill }}
                    aria-hidden
                  />
                  {slice.label}
                </span>
              </TableCell>
              <TableCell className="tabular-nums">{slice.value.toLocaleString()}</TableCell>
              <TableCell className="w-full">
                <Progress className="w-full" value={pct} aria-label={`${slice.label} share`} />
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

export function InfoStackedBar({
  slices,
  activeTypeIndex,
}: {
  slices: CompositionSlice[];
  className?: string;
  activeTypeIndex?: number | null;
}) {
  return (
    <CompositionTable
      slices={slices}
      activeTypeIndex={activeTypeIndex}
      testId="info-stacked-bar"
    />
  );
}

export function InfoCategoryComposition({
  allSlices,
  selectionSlices,
  selectionLabel,
  activeTypeIndex,
}: {
  allSlices: CompositionSlice[];
  selectionSlices: CompositionSlice[];
  selectionLabel: string;
  activeTypeIndex?: number | null;
}) {
  return (
    <div className="flex w-full flex-col gap-2" data-testid="info-category-composition">
      <div data-testid="info-selection-bar-row">
        <p className="m-0 truncate text-xs font-medium" title={selectionLabel}>
          {selectionLabel}
        </p>
        <CompositionTable
          slices={selectionSlices}
          activeTypeIndex={activeTypeIndex}
          testId="info-selection-bar"
        />
      </div>
      <div data-testid="info-allcells-bar-row">
        <p className="m-0 text-xs font-medium">All cells</p>
        <CompositionTable slices={allSlices} testId="info-allcells-bar" />
      </div>
    </div>
  );
}
