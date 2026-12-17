import { useLayoutEffect, useRef, useState } from "react";
import { cn } from "@/lib/utils";

const PORTAL_THEME = ["dark", "landmarks--light", "landmarks--dark", "landmarks--image"] as const;

function portalClassName(widget: HTMLElement) {
  return cn(
    "milume-widget pointer-events-none fixed inset-0 z-50 [&>*]:pointer-events-auto",
    PORTAL_THEME.filter((name) => widget.classList.contains(name)),
  );
}

/** Host lives inside `.milume-widget` so `widget.contains(menu)` stays true, including fullscreen. */
export function widgetPortalHost(widget: HTMLElement | null): HTMLElement | null {
  if (!widget) return null;
  const existing = widget.querySelector(":scope > [data-milume-portal]");
  return existing instanceof HTMLElement ? existing : null;
}

export function ensureWidgetPortalHost(widget: HTMLElement): HTMLElement {
  let host = widgetPortalHost(widget);
  if (!host) {
    host = widget.ownerDocument.createElement("div");
    host.setAttribute("data-milume-portal", "");
    widget.appendChild(host);
  }
  host.className = portalClassName(widget);
  return host;
}

/** Portal host inside the widget root (same shadow root as the widget). */
export function useWidgetPortalContainer() {
  const wrapRef = useRef<HTMLDivElement>(null);
  const [portalEl, setPortalEl] = useState<HTMLElement | null>(null);

  useLayoutEffect(() => {
    const widget = wrapRef.current?.closest(
      ".milume-widget",
    ) as HTMLElement | null;
    if (!widget) return;

    const host = ensureWidgetPortalHost(widget);
    const apply = () => {
      host.className = portalClassName(widget);
    };
    apply();
    const observer = new MutationObserver(apply);
    observer.observe(widget, { attributes: true, attributeFilter: ["class"] });
    setPortalEl(host);
    return () => observer.disconnect();
  }, []);

  return [wrapRef, portalEl] as const;
}
