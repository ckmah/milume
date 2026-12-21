import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  addPlane,
  applyPreset,
  EMPTY_SLICE,
  flipPlane,
  mapPlane,
  type SliceBounds,
  type SlicePreset,
  type SliceState,
} from "../../volume-cube/slice-state";

const PRESETS: { id: SlicePreset; label: string }[] = [
  { id: "single", label: "Single" },
  { id: "slab", label: "Slab" },
  { id: "cutaway", label: "Cutaway" },
];

export function InspectSlice({
  slice,
  bounds,
  onChange,
  onReset,
}: {
  slice: SliceState;
  bounds: SliceBounds;
  onChange: (next: SliceState) => void;
  onReset: () => void;
}) {
  const selected = slice.planes.find((plane) => plane.id === slice.selectedId) ?? null;
  const active = slice.planes.length > 0;
  return (
    <div className="flex flex-col gap-2" data-inspect-slice="">
      <Label>Slice</Label>
      <div className="flex flex-wrap items-center gap-1">
        <ToggleGroup
          size="sm"
          spacing={1}
          aria-label="Slice preset"
          value={[]}
          onValueChange={(next) => {
            const value = next[0];
            if (value === "single" || value === "slab" || value === "cutaway") {
              onChange(applyPreset(slice, value, bounds));
            }
          }}
        >
          {PRESETS.map((preset) => (
            <ToggleGroupItem key={preset.id} value={preset.id} role="radio" aria-label={preset.label}>
              {preset.label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {active ? (
          <>
            <Button type="button" size="sm" variant="outline" onClick={() => onChange({ ...EMPTY_SLICE, snapAxes: slice.snapAxes })}>
              Off
            </Button>
            <Button type="button" size="sm" variant="outline" aria-label="Reset slice" onClick={onReset}>
              Reset
            </Button>
          </>
        ) : null}
      </div>
      {active ? (
        <div className="flex flex-wrap items-center gap-1" data-slice-pills="">
          {slice.planes.map((plane, index) => (
            <Button
              key={plane.id}
              type="button"
              size="sm"
              variant={plane.id === slice.selectedId ? "default" : "outline"}
              aria-pressed={plane.id === slice.selectedId}
              aria-label={`Plane ${index + 1}`}
              onClick={() => onChange({ ...slice, selectedId: plane.id })}
            >
              {index + 1}
            </Button>
          ))}
          <Button
            type="button"
            size="sm"
            variant="outline"
            aria-label="Add plane"
            disabled={slice.planes.length >= 6}
            onClick={() => onChange(addPlane(slice, bounds))}
          >
            +
          </Button>
          {selected ? (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChange(mapPlane(slice, selected.id, flipPlane))}
              >
                Flip
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                aria-label="Remove plane"
                onClick={() => {
                  const planes = slice.planes.filter((plane) => plane.id !== selected.id);
                  onChange({ ...slice, planes, selectedId: planes[0]?.id ?? null });
                }}
              >
                Remove
              </Button>
            </>
          ) : null}
        </div>
      ) : null}
      <div className="flex items-center gap-2">
        <Switch
          checked={slice.snapAxes}
          onCheckedChange={(checked) => onChange({ ...slice, snapAxes: checked === true })}
          aria-label="Snap to axes"
        />
        <Label>Snap to axes</Label>
      </div>
    </div>
  );
}
