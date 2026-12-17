import { createContext, useContext } from "react";

/** The `.milume-widget` / `.landmarks` root. Popup portals resolve `[data-milume-portal]` inside it. */
export const WidgetPortalContext = createContext<HTMLElement | null>(null);

export function useWidgetPortal(): HTMLElement | null {
  return useContext(WidgetPortalContext);
}
