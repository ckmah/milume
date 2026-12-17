import { useEffect, useLayoutEffect, useState } from "react";
import {
  CircleMinusIcon,
  CopyPlusIcon,
  EyeIcon,
  EyeOffIcon,
  PencilIcon,
  Trash2Icon,
  WaypointsIcon,
} from "lucide-react";

import {
  ContextMenu,
  ContextMenuContent,
  ContextMenuItem,
  ContextMenuShortcut,
  ContextMenuTrigger,
} from "@/components/ui/context-menu";

import type { EngineHandle } from "../engine";
import { NODE_EDITABLE } from "../helpers";
import type { LandmarksModel } from "../use-landmarks-model";
import { chromeMenuClass } from "./primitives";
import { useWidgetPortalContainer } from "./use-widget-portal";

type MenuState = {
  index: number;
  clientX: number;
  clientY: number;
  mode?: string;
  hit?: "vertex" | "edge" | "body";
  vertexIndex?: number;
  afterIndex?: number;
  insertX?: number | null;
  insertY?: number | null;
} | null;

/** Right-click context menu driven by the engine payload. */
export function LandmarkCanvasMenu({
  lm,
  engine,
}: {
  lm: LandmarksModel;
  engine: EngineHandle | null;
  rootEl: HTMLElement | null;
}) {
  const [wrapRef] = useWidgetPortalContainer();
  const [menu, setMenu] = useState<MenuState>(null);

  useEffect(() => {
    if (!engine?.subscribeLandmarkMenu) return;
    return engine.subscribeLandmarkMenu((evt) => {
      setMenu({
        index: evt.index,
        clientX: evt.clientX,
        clientY: evt.clientY,
        mode: evt.mode,
        hit: evt.hit,
        vertexIndex: evt.vertexIndex,
        afterIndex: evt.afterIndex,
        insertX: evt.insertX,
        insertY: evt.insertY,
      });
    });
  }, [engine]);

  useLayoutEffect(() => {
    if (!menu) return;
    const trigger = wrapRef.current?.querySelector(
      "[data-slot='context-menu-trigger']",
    );
    if (!(trigger instanceof HTMLElement)) return;
    trigger.dispatchEvent(
      new MouseEvent("contextmenu", {
        bubbles: true,
        cancelable: true,
        view: window,
        clientX: menu.clientX,
        clientY: menu.clientY,
        button: 2,
      }),
    );
  }, [menu, wrapRef]);

  const item = menu ? lm.landmarks[menu.index] : null;
  const open = Boolean(menu && item);

  const close = () => setMenu(null);
  const run = (fn: () => void) => {
    fn();
    close();
  };

  const inNodeMode = menu?.mode === "node";
  const nodeEditable = item ? NODE_EDITABLE.includes(String(item.type || "")) : false;
  const showDeleteNode =
    Boolean(menu) && inNodeMode && nodeEditable && menu?.hit === "vertex";
  const showInsertNode =
    Boolean(menu) &&
    inNodeMode &&
    nodeEditable &&
    menu?.hit === "edge" &&
    menu.afterIndex != null &&
    menu.afterIndex >= 0 &&
    menu.insertX != null &&
    menu.insertY != null;

  return (
    <div ref={wrapRef}>
      <ContextMenu
        open={open}
        onOpenChange={(next) => {
          if (!next) setMenu(null);
        }}
      >
        <ContextMenuTrigger
          className="pointer-events-none fixed size-px opacity-0"
          style={
            menu
              ? { left: menu.clientX, top: menu.clientY }
              : { left: 0, top: 0 }
          }
        />
        {menu && item ? (
          <ContextMenuContent
            id="landmarks-canvas-menu"
            data-testid="landmarks-canvas-menu"
            className={chromeMenuClass}
          >
            {showInsertNode ? (
              <ContextMenuItem
                onClick={() =>
                  run(() => {
                    engine?.insertVertexAt?.(
                      menu.index,
                      menu.afterIndex!,
                      [menu.insertX!, menu.insertY!],
                    );
                  })
                }
              >
                <WaypointsIcon className="size-3.5" />
                Insert node
              </ContextMenuItem>
            ) : null}
            {showDeleteNode ? (
              <ContextMenuItem
                variant="destructive"
                onClick={() =>
                  run(() => {
                    engine?.deleteActiveVertex?.();
                  })
                }
              >
                <CircleMinusIcon className="size-3.5" />
                Delete node
                <ContextMenuShortcut>⌫</ContextMenuShortcut>
              </ContextMenuItem>
            ) : null}
            <ContextMenuItem onClick={() => run(() => lm.toggleLandmarkHidden(menu.index))}>
              {item.hidden ? (
                <EyeIcon className="size-3.5" />
              ) : (
                <EyeOffIcon className="size-3.5" />
              )}
              {item.hidden ? "Show" : "Hide"}
            </ContextMenuItem>
            <ContextMenuItem
              onClick={() =>
                run(() => {
                  const next = window.prompt("Rename landmark", item.id);
                  if (next != null) lm.renameLandmark(menu.index, next);
                })
              }
            >
              <PencilIcon className="size-3.5" />
              Rename
            </ContextMenuItem>
            <ContextMenuItem onClick={() => run(() => lm.duplicateLandmark(menu.index))}>
              <CopyPlusIcon className="size-3.5" />
              Duplicate
            </ContextMenuItem>
            {!inNodeMode ? (
              <ContextMenuItem
                variant="destructive"
                onClick={() => run(() => lm.deleteLandmark(menu.index))}
              >
                <Trash2Icon className="size-3.5" />
                Delete
                <ContextMenuShortcut>⌫</ContextMenuShortcut>
              </ContextMenuItem>
            ) : null}
          </ContextMenuContent>
        ) : null}
      </ContextMenu>
    </div>
  );
}
