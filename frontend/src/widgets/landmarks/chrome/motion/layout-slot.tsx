import type { ReactNode } from "react";

export function ChromeLayoutGroup({ children }: { id: string; children: ReactNode }) {
  return children;
}

export function LayoutSlot({ children }: { layoutId: string; children: ReactNode }) {
  return <div>{children}</div>;
}
