import {
  forwardRef,
  useContext,
  type ComponentType,
  type ForwardedRef,
  type ReactNode,
} from "react";
import { Combobox as ComboboxBase } from "@base-ui/react";
import { ContextMenu as ContextMenuBase } from "@base-ui/react/context-menu";
import { Menu as MenuBase } from "@base-ui/react/menu";
import { Popover as PopoverBase } from "@base-ui/react/popover";
import { PreviewCard as PreviewCardBase } from "@base-ui/react/preview-card";
import { Select as SelectBase } from "@base-ui/react/select";
import { Tooltip as TooltipBase } from "@base-ui/react/tooltip";

import { widgetPortalHost } from "@/widgets/landmarks/chrome/use-widget-portal";
import { WidgetPortalContext } from "@/widgets/landmarks/chrome/widget-portal-context";

type PortalProps = {
  container?: HTMLElement | null;
  children?: ReactNode;
};

type WithPortal = { Portal: ComponentType<PortalProps> };

function popupContainer(widget: HTMLElement | null): HTMLElement | undefined {
  if (!widget) return undefined;
  return widgetPortalHost(widget) ?? widget;
}

function withWidgetPortal<T extends WithPortal>(ns: T): T {
  const Original = ns.Portal as ComponentType<PortalProps & { ref?: ForwardedRef<HTMLDivElement> }>;
  function WidgetPopupPortal(props: PortalProps, ref: ForwardedRef<HTMLDivElement>) {
    const widget = useContext(WidgetPortalContext);
    return (
      <Original
        {...props}
        ref={ref}
        container={props.container ?? popupContainer(widget)}
      />
    );
  }
  const Portal = forwardRef(WidgetPopupPortal);
  return { ...ns, Portal: Portal as T["Portal"] };
}

export const Combobox = withWidgetPortal(ComboboxBase);
export const ContextMenu = withWidgetPortal(ContextMenuBase);
export const Menu = withWidgetPortal(MenuBase);
export const Popover = withWidgetPortal(PopoverBase);
export const PreviewCard = withWidgetPortal(PreviewCardBase);
export const Select = withWidgetPortal(SelectBase);
export const Tooltip = withWidgetPortal(TooltipBase);
