import { useCallback, useMemo, useRef, useState } from "react";

import {
  Accordion,
  AccordionContent,
  AccordionItem,
  AccordionTrigger,
} from "@/components/ui/accordion";
import { FieldDescription } from "@/components/ui/field";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { Label } from "@/components/ui/label";
import { Switch } from "@/components/ui/switch";

import { channelDisplayColor } from "@/widgets/volume-cube/tint-palette";

import type { ImageChannelRow, LandmarksModel } from "../use-landmarks-model";
import { ChannelColorPicker } from "./channel-color-picker";
import { cellSizeControl, knownUmPerUnit } from "./layers-size";
import { formatSliderReadout } from "./slider-readout";
import { SliderField } from "./slider-field";

const MAX_VISIBLE_CHANNELS = 6;

function channelAlpha(ch: ImageChannelRow, fallback: number): number {
  return typeof ch.alpha === "number" && Number.isFinite(ch.alpha)
    ? Math.min(1, Math.max(0, ch.alpha))
    : fallback;
}

function contrastCeiling(name: string, hi: number, domain: Map<string, number>): number {
  const seeded = domain.get(name);
  if (seeded != null) return seeded;
  const next = Math.max(255, Math.ceil(hi * 4));
  domain.set(name, next);
  return next;
}

function ImageSliderRows({
  ch,
  fallbackAlpha,
  domain,
  solo,
  lm,
}: {
  ch: ImageChannelRow;
  fallbackAlpha: number;
  domain: Map<string, number>;
  solo: boolean;
  lm: LandmarksModel;
}) {
  const lo = ch.contrast_limits?.[0] ?? 0;
  const hi = ch.contrast_limits?.[1] ?? 255;
  const ceiling = contrastCeiling(ch.name, hi, domain);
  const alpha = channelAlpha(ch, fallbackAlpha);
  const contrastLabel = `${ch.name} contrast`;
  const opacityLabel = `${ch.name} opacity`;
  return (
    <>
      <SliderField
        className="landmarks-slider-row--contrast"
        label={contrastLabel}
        ariaLabel={contrastLabel}
        testId={solo ? "layer-image-contrast" : `layer-channel-contrast-${ch.name}`}
        min={0}
        max={ceiling}
        step={1}
        value={[lo, hi]}
        formatValue={(v) => formatSliderReadout(v, 1)}
        onValueChange={(next) => {
          if (!Array.isArray(next)) return;
          lm.patchImageChannel(ch.name, { contrast_limits: [next[0]!, next[1]!] });
        }}
        onReset={() => lm.patchImageChannel(ch.name, { contrast_limits: [0, Math.min(255, ceiling)] })}
      />
      <SliderField
        className="landmarks-slider-row--alpha"
        label={opacityLabel}
        ariaLabel={opacityLabel}
        testId={solo ? "layer-image-opacity" : `layer-channel-opacity-${ch.name}`}
        min={0}
        max={1}
        step={0.01}
        value={alpha}
        onValueChange={(next) => {
          if (typeof next === "number") lm.patchImageChannel(ch.name, { alpha: next });
        }}
        onReset={() => lm.patchImageChannel(ch.name, { alpha: fallbackAlpha })}
      />
    </>
  );
}

function formatImageHeaderLabel(channels: ImageChannelRow[]): string {
  const on = channels.filter((c) => c.visible);
  if (!on.length) return "Image";
  if (on.length === 1) return `Image · ${on[0]!.name}`;
  if (on.length === 2) return `Image · ${on[0]!.name} + ${on[1]!.name}`;
  return `Image · ${on.length} channels`;
}

function ImageChannelRowControl({
  ch,
  index,
  solo,
  onToggle,
  onColor,
}: {
  ch: ImageChannelRow;
  index: number;
  solo: boolean;
  onToggle: (next: boolean) => void;
  onColor: (next: string | null) => void;
}) {
  const tint = channelDisplayColor(ch.color, index, solo);
  return (
    <Item
      size="xs"
      data-testid={`layer-channel-row-${ch.name}`}
      className="landmarks-image-channel-row cursor-pointer"
      tabIndex={0}
      onClick={() => onToggle(!ch.visible)}
      onKeyDown={(event) => {
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onToggle(!ch.visible);
        }
      }}
    >
      <ItemMedia>
        <span
          className="landmarks-layer-swatch landmarks-channel-color-swatch"
          style={{ backgroundColor: tint }}
          aria-hidden
        />
      </ItemMedia>
      <ItemContent>
        <ItemTitle className="landmarks-image-channel-row__name">{ch.name}</ItemTitle>
      </ItemContent>
      <ItemActions>
        <span onClick={(event) => event.stopPropagation()} onKeyDown={(event) => event.stopPropagation()}>
          <ChannelColorPicker name={ch.name} color={tint} onColorChange={onColor} />
        </span>
        <Switch
          size="sm"
          checked={ch.visible}
          aria-label={`Show ${ch.name}`}
          data-testid={`layer-channel-${ch.name}`}
          onClick={(event) => event.stopPropagation()}
          onCheckedChange={(next) => onToggle(next)}
        />
      </ItemActions>
    </Item>
  );
}

/** How the volume is drawn: gamma, and maximum intensity instead of accumulated samples. */
function VolumeLookRows({ lm }: { lm: LandmarksModel }) {
  return (
    <>
      <SliderField
        label="Gamma"
        min={0.2}
        max={3}
        step={0.05}
        value={lm._inspect_gamma ?? 1}
        formatValue={(v) => v.toFixed(2)}
        onValueChange={(next) => {
          if (typeof next === "number") lm.setVolumeLook({ gamma: next });
        }}
      />
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor="landmarks-mip">Max intensity</Label>
        <Switch id="landmarks-mip" checked={lm._image_mip === true} onCheckedChange={(mip) => lm.setVolumeLook({ mip })} />
      </div>
    </>
  );
}

/** Layers accordion body: Cells, optional transcripts, and optional Image. */
export function LayersStackSection({ lm, volumeLook = false }: { lm: LandmarksModel; volumeLook?: boolean }) {
  const { category_columns, volume, active_category } = lm;
  const contrastDomain = useRef(new Map<string, number>());
  const [channelCapHint, setChannelCapHint] = useState(false);
  const hasImage = Boolean(volume?.image_url);
  const hasTranscripts = Boolean(lm._transcripts_xyz);
  const transcriptsVisible = lm._transcripts_visible !== false;
  const channels = lm._image_channels?.length ? lm._image_channels : volume?.channels ?? [];
  const imageVisible = lm._image_visible !== false;
  const imageAlpha = lm._image_alpha ?? 0.55;
  const pointSize = lm.point_size ?? 1;
  const cellsVisible = lm._cells_visible !== false;
  const cellsOpacity = lm._cells_opacity ?? 0.8;
  const umPerUnit = knownUmPerUnit(lm._um_per_unit);
  const sizeControl = useMemo(
    () => cellSizeControl(pointSize, umPerUnit, lm.x_bounds),
    [lm.x_bounds, pointSize, umPerUnit],
  );
  const activeCol =
    category_columns.find((c) => c.name === active_category) ||
    category_columns[0] ||
    null;
  const cellsHeader =
    activeCol?.name && activeCol.name !== "category"
      ? `Cells · ${activeCol.name}`
      : "Cells";
  const displayChannels = useMemo(
    () => channels.filter((c) => !c.constant_zero),
    [channels],
  );

  const visibleChannels = useMemo(
    () => displayChannels.filter((c) => c.visible),
    [displayChannels],
  );

  const imageHeaderLabel = useMemo(
    () => formatImageHeaderLabel(displayChannels),
    [displayChannels],
  );

  const toggleChannel = useCallback(
    (name: string, next: boolean) => {
      if (next) {
        const visibleCount = displayChannels.filter((c) => c.visible).length;
        if (visibleCount >= MAX_VISIBLE_CHANNELS) {
          setChannelCapHint(true);
          return;
        }
      }
      setChannelCapHint(false);
      lm.patchImageChannel(name, { visible: next });
    },
    [displayChannels, lm],
  );

  if (!category_columns.length && !hasImage && !hasTranscripts) {
    return (
      <FieldDescription>
        No layers yet. Load category columns or a volume image in the notebook.
      </FieldDescription>
    );
  }

  const multiImage = displayChannels.length > 1;
  const imageBody = (
    <div className="landmarks-layers-stack__nested landmarks-image-controls flex flex-col">
      {multiImage
        ? displayChannels.map((ch, index) => (
            <div key={ch.name} className="flex flex-col">
              <ImageChannelRowControl
                ch={ch}
                index={index}
                solo={ch.visible && visibleChannels.length === 1}
                onToggle={(next) => toggleChannel(ch.name, next)}
                onColor={(next) => lm.patchImageChannel(ch.name, { color: next })}
              />
              <ImageSliderRows
                ch={ch}
                fallbackAlpha={imageAlpha}
                domain={contrastDomain.current}
                solo={false}
                lm={lm}
              />
            </div>
          ))
        : displayChannels[0]
          ? (
            <ImageSliderRows
              ch={displayChannels[0]}
              fallbackAlpha={imageAlpha}
              domain={contrastDomain.current}
              solo={true}
              lm={lm}
            />
          )
          : null}
      {volumeLook && volume?.is_3d ? <VolumeLookRows lm={lm} /> : null}
      {multiImage && channelCapHint ? (
        <p className="m-0 text-xs text-foreground/80">
          At most {MAX_VISIBLE_CHANNELS} channels at once.
        </p>
      ) : null}
    </div>
  );

  return (
    <Accordion defaultValue={["cells"]} className="landmarks-layers-stack rounded-none border-0">
      {category_columns.length ? (
        <AccordionItem value="cells">
          <div className="flex items-center" data-testid="layers-cells-row">
            <AccordionTrigger
              className="flex-1"
              data-testid="layers-cells-header"
              aria-label="Cells layer"
            >
              <span className="landmarks-layer-label">{cellsHeader}</span>
            </AccordionTrigger>
            <Switch
              size="sm"
              checked={cellsVisible}
              aria-label={cellsVisible ? "Hide cells layer" : "Show cells layer"}
              data-testid="layer-toggle-cells"
              onCheckedChange={(next) => lm.setCellsVisible(next)}
            />
          </div>
          <AccordionContent>
            <SliderField
              className="landmarks-slider-row--point-size"
              label={sizeControl.caption}
              ariaLabel={umPerUnit != null ? "Cell dot diameter" : "Cell point size"}
              testId="layer-cells-point-size"
              min={sizeControl.min}
              max={sizeControl.max}
              step={sizeControl.step}
              disabled={!cellsVisible}
              value={sizeControl.value}
              formatValue={(v) => `${formatSliderReadout(v, sizeControl.step)} ${sizeControl.unit}`}
              onValueChange={(next) => {
                if (typeof next !== "number" || !cellsVisible) return;
                lm.setPointSize(sizeControl.toPointSize(next));
              }}
              onReset={() => lm.setPointSize(1)}
            />
            <SliderField
              className="landmarks-slider-row--cells-opacity"
              label="Opacity"
              ariaLabel="Cells opacity"
              testId="layer-cells-opacity"
              min={0}
              max={1}
              step={0.01}
              value={cellsOpacity}
              onValueChange={(next) => {
                if (typeof next === "number") lm.setCellsOpacity(next);
              }}
              onReset={() => lm.setCellsOpacity(0.8)}
            />
          </AccordionContent>
        </AccordionItem>
      ) : null}

      {hasTranscripts ? (
        <AccordionItem value="transcripts">
          <div className="flex items-center" data-testid="layers-transcripts-row">
            <AccordionTrigger
              className="flex-1"
              data-testid="layers-transcripts-header"
              aria-label="Transcripts layer"
            >
              <span className="landmarks-layer-label">Transcripts</span>
            </AccordionTrigger>
            <Switch
              size="sm"
              checked={transcriptsVisible}
              aria-label={transcriptsVisible ? "Hide transcripts layer" : "Show transcripts layer"}
              data-testid="layer-toggle-transcripts"
              onCheckedChange={(next) => lm.setTranscriptsVisible(next)}
            />
          </div>
        </AccordionItem>
      ) : null}

      {hasImage ? (
        <AccordionItem value="image">
          <div className="flex items-center" data-testid="layers-image-header">
            <AccordionTrigger
              className="flex-1"
              data-testid="layers-image-row"
              aria-label="Image layer"
            >
              <span className="landmarks-layer-label">{imageHeaderLabel}</span>
            </AccordionTrigger>
            <Switch
              size="sm"
              checked={imageVisible}
              aria-label={imageVisible ? "Hide image layer" : "Show image layer"}
              data-testid="layer-toggle-image"
              onCheckedChange={(next) => lm.setImageVisible(next)}
            />
          </div>
          <AccordionContent>
            {multiImage ? (
              <div className="landmarks-image-channel-list overflow-x-hidden" data-testid="layer-channel-list">
                {imageBody}
              </div>
            ) : (
              imageBody
            )}
          </AccordionContent>
        </AccordionItem>
      ) : null}
    </Accordion>
  );
}

export function layersStackCount(lm: LandmarksModel): number {
  let n = lm.category_columns.length > 0 ? 1 : 0;
  if (lm.volume?.image_url) n += 1;
  if (lm._transcripts_xyz) n += 1;
  return n;
}
