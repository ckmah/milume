import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import {
  addPlane,
  applyPreset,
  flipPlane,
  mapPlane,
  type SliceBounds,
  type SlicePreset,
  type SliceState,
} from "../../volume-cube/slice-state";

const PRESETS: { id: SlicePreset; label: string }[] = [
  { id: "single", label: "Single" },
  { id: "slab", label: "Slab" },
  { id: "corner", label: "Corner" },
  { id: "wedge", label: "Wedge" },
];

export function InspectSlice({
  slice,
  bounds,
  onChange,
}: {
  slice: SliceState;
  bounds: SliceBounds;
  onChange: (next: SliceState) => void;
}) {
  const selected = slice.planes.find((plane) => plane.id === slice.selectedId) ?? null;
  return (
    <div className="flex flex-col gap-2" data-inspect-slice="">
      <Label>Slice</Label>
      <ToggleGroup
        size="sm"
        spacing={1}
        aria-label="Slice preset"
        value={[]}
        onValueChange={(next) => {
          const value = next[0];
          if (value === "single" || value === "slab" || value === "corner" || value === "wedge") {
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
      <ToggleGroup
        size="sm"
        spacing={1}
        aria-label="Slice mode"
        value={[slice.mode]}
        onValueChange={(next) => {
          const value = next[0];
          if (value === "intersect" || value === "cutaway") onChange({ ...slice, mode: value });
        }}
      >
        <ToggleGroupItem value="intersect" role="radio" aria-checked={slice.mode === "intersect"} aria-label="Intersect">
          Intersect
        </ToggleGroupItem>
        <ToggleGroupItem value="cutaway" role="radio" aria-checked={slice.mode === "cutaway"} aria-label="Cutaway">
          Cutaway
        </ToggleGroupItem>
      </ToggleGroup>
      <div className="flex flex-wrap gap-1" data-slice-pills="">
        {slice.planes.map((plane, index) => (
          <Button
            key={plane.id}
            type="button"
            size="sm"
            variant={plane.id === slice.selectedId ? "default" : "outline"}
            aria-pressed={plane.id === slice.selectedId}
            onClick={() => onChange({ ...slice, selectedId: plane.id })}
          >
            Plane {index + 1}
          </Button>
        ))}
        <Button
          type="button"
          size="sm"
          variant="outline"
          disabled={slice.planes.length >= 6}
          onClick={() => onChange(addPlane(slice, bounds))}
        >
          Add plane
        </Button>
      </div>
      {selected ? (
        <div className="flex flex-wrap gap-1">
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
            onClick={() =>
              onChange(mapPlane(slice, selected.id, (plane) => ({ ...plane, visible: !plane.visible })))
            }
          >
            {selected.visible ? "Hide" : "Show"}
          </Button>
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => {
              const planes = slice.planes.filter((plane) => plane.id !== selected.id);
              onChange({ ...slice, planes, selectedId: planes[0]?.id ?? null });
            }}
          >
            Delete
          </Button>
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
