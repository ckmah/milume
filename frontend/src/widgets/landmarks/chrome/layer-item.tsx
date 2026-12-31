import { useState, type ReactNode } from "react";
import {
  ArrowDownIcon,
  ArrowUpIcon,
  EllipsisVerticalIcon,
  EyeIcon,
  EyeOffIcon,
  PencilIcon,
  Trash2Icon,
} from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  HoverCard,
  HoverCardContent,
  HoverCardTrigger,
} from "@/components/ui/hover-card";
import { Input } from "@/components/ui/input";
import {
  Item,
  ItemActions,
  ItemContent,
  ItemMedia,
  ItemTitle,
} from "@/components/ui/item";
import { cn } from "@/lib/utils";

import { ColorSwatch } from "./toolbar-chrome";
import { FLOAT_PANEL } from "./sections";

export function LayerItem({
  active,
  color,
  swatchVariant = "solid",
  swatchFillOpacity,
  label,
  hidden,
  disabled,
  onSelect,
  onRename,
  onDelete,
  onToggleHidden,
  onMoveUp,
  onMoveDown,
  onAddToGroup,
  onRemoveFromGroup,
  thumbnail,
  hoverContent,
  testId,
  groupIndex,
  meta,
  title,
}: {
  active: boolean;
  color?: string;
  swatchVariant?: "solid" | "landmark" | "selection";
  swatchFillOpacity?: number;
  label: string;
  hidden?: boolean;
  disabled?: boolean;
  onSelect: (e?: React.MouseEvent) => void;
  onRename?: (next: string) => void;
  onDelete?: () => void;
  onToggleHidden?: () => void;
  onMoveUp?: () => void;
  onMoveDown?: () => void;
  onAddToGroup?: () => void;
  onRemoveFromGroup?: () => void;
  thumbnail?: string | null;
  hoverContent?: ReactNode;
  testId?: string;
  groupIndex?: number;
  /** Right-aligned figure, such as a share. A row with one lets its name wrap to two lines. */
  meta?: ReactNode;
  title?: string;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(label);
  const [cardOpen, setCardOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const hasMenu = !!(
    onRename ||
    onDelete ||
    onToggleHidden ||
    onMoveUp ||
    onMoveDown ||
    onAddToGroup ||
    onRemoveFromGroup
  );

  const startRename = () => {
    if (!onRename || disabled) return;
    setDraft(label);
    setEditing(true);
  };

  const row = (
    <Item
      size="xs"
      variant={active ? "muted" : "default"}
      role="listitem"
      data-testid={testId}
      aria-current={active || undefined}
      aria-disabled={disabled || undefined}
      className={cn(
        "landmarks-layer-row cursor-pointer",
        disabled && "cursor-default opacity-60",
        hidden && "opacity-50",
      )}
      tabIndex={disabled ? -1 : 0}
      onClick={(event) => {
        if (!disabled) onSelect(event);
      }}
      onKeyDown={(event) => {
        if (disabled) return;
        if (event.key === "Enter" || event.key === " ") {
          event.preventDefault();
          onSelect();
        }
      }}
    >
      <ItemMedia>
        {thumbnail ? (
          <img
            data-testid="selection-thumb"
            src={thumbnail}
            alt=""
            className="landmarks-layer-thumb size-7 object-cover"
            style={color ? { borderColor: color } : undefined}
          />
        ) : (
          <ColorSwatch
            color={color}
            variant={swatchVariant}
            fillOpacity={swatchFillOpacity}
          />
        )}
      </ItemMedia>
      <ItemContent>
        {editing && onRename ? (
          <Input
            aria-label="Rename layer"
            value={draft}
            autoFocus
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              onRename(draft);
              setEditing(false);
            }}
            onKeyDown={(event) => {
              event.stopPropagation();
              if (event.key === "Enter") {
                event.preventDefault();
                onRename(draft);
                setEditing(false);
              } else if (event.key === "Escape") {
                event.preventDefault();
                setDraft(label);
                setEditing(false);
              }
            }}
          />
        ) : (
          <ItemTitle
            className="landmarks-layer-label"
            title={title ?? label}
            onDoubleClick={(event) => {
              if (!onRename) return;
              event.preventDefault();
              event.stopPropagation();
              startRename();
            }}
          >
            {groupIndex != null ? (
              <span className="tabular-nums text-muted-foreground" data-testid="pseudospace-index">
                {groupIndex + 1}
              </span>
            ) : null}
            <span className={meta == null ? "truncate" : "line-clamp-2 wrap-anywhere"}>{label}</span>
          </ItemTitle>
        )}
      </ItemContent>
      {meta != null ? <ItemActions className="tabular-nums text-muted-foreground">{meta}</ItemActions> : null}
      {hasMenu ? (
        <ItemActions>
          <DropdownMenu onOpenChange={setMenuOpen}>
            <DropdownMenuTrigger
              render={
                <Button
                  type="button"
                  variant="ghost"
                  size="icon-xs"
                  aria-label="Layer actions"
                  onClick={(event) => event.stopPropagation()}
                />
              }
            >
              <EllipsisVerticalIcon />
            </DropdownMenuTrigger>
            <DropdownMenuContent
              side="right"
              align="start"
              sideOffset={6}
              onClick={(event) => event.stopPropagation()}
            >
              <DropdownMenuGroup>
                {onMoveUp ? (
                  <DropdownMenuItem onClick={() => onMoveUp()}>
                    <ArrowUpIcon />
                    Move up
                  </DropdownMenuItem>
                ) : null}
                {onMoveDown ? (
                  <DropdownMenuItem onClick={() => onMoveDown()}>
                    <ArrowDownIcon />
                    Move down
                  </DropdownMenuItem>
                ) : null}
                {onAddToGroup ? (
                  <DropdownMenuItem onClick={() => onAddToGroup()}>Add to pseudospace</DropdownMenuItem>
                ) : null}
                {onRemoveFromGroup ? (
                  <DropdownMenuItem onClick={() => onRemoveFromGroup()}>
                    Remove from pseudospace
                  </DropdownMenuItem>
                ) : null}
                {onToggleHidden ? (
                  <DropdownMenuItem onClick={() => onToggleHidden()}>
                    {hidden ? <EyeIcon /> : <EyeOffIcon />}
                    {hidden ? "Show" : "Hide"}
                  </DropdownMenuItem>
                ) : null}
                {onRename ? (
                  <DropdownMenuItem onClick={() => startRename()}>
                    <PencilIcon />
                    Rename
                  </DropdownMenuItem>
                ) : null}
                {onDelete ? (
                  <DropdownMenuItem variant="destructive" onClick={() => onDelete()}>
                    <Trash2Icon />
                    Delete
                  </DropdownMenuItem>
                ) : null}
              </DropdownMenuGroup>
            </DropdownMenuContent>
          </DropdownMenu>
        </ItemActions>
      ) : null}
    </Item>
  );

  if (!hoverContent) return row;
  return (
    <HoverCard open={cardOpen && !menuOpen && !editing} onOpenChange={setCardOpen}>
      <HoverCardTrigger render={row} delay={350} closeDelay={80} />
      <HoverCardContent
        data-testid="selection-card"
        side="right"
        align="start"
        sideOffset={10}
        className={cn(FLOAT_PANEL, "landmarks__selection-card")}
      >
        {hoverContent}
      </HoverCardContent>
    </HoverCard>
  );
}
