import { Children, isValidElement, type ReactNode } from "react";

import { cn } from "@/lib/utils";

function rowKey(row: ReactNode, index: number): string {
  if (isValidElement(row) && row.key != null) return String(row.key);
  return `group-row-${index}`;
}

export function GroupBody({
  open,
  className,
  children,
}: {
  open: boolean;
  className?: string;
  children?: ReactNode;
}) {
  if (!open) return null;
  const rows = Children.toArray(children).filter(
    (row) => typeof row !== "string" || row.trim().length > 0,
  );
  return (
    <div data-group-rise="" className={className} style={{ overflow: "hidden" }}>
      {rows.map((row, index) => (
        <div key={rowKey(row, index)} data-group-row="" className="min-w-0 w-full">
          {row}
        </div>
      ))}
    </div>
  );
}

export function GroupChevron({
  open,
  className,
  children,
}: {
  open: boolean;
  className?: string;
  children?: ReactNode;
}) {
  return (
    <span
      className={cn("inline-flex items-center justify-center", className)}
      style={{
        transform: open ? "rotate(90deg)" : "rotate(0deg)",
        transition: "transform 150ms ease",
      }}
    >
      {children}
    </span>
  );
}

export function BandPlate({ show }: { show: boolean }) {
  if (!show) return null;
  return <div className="landmarks-panel-band__plate" data-panel-shade="" aria-hidden />;
}
