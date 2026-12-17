import { cn } from "@/lib/utils";

/** One continuous color bar. Legends pair this with an Item list. */
export function ColorRamp({
  colors,
  label,
  className,
  testId,
}: {
  colors: readonly string[];
  label: string;
  className?: string;
  testId?: string;
}) {
  const stops = colors.length ? colors : ["var(--muted-foreground)"];
  const background =
    stops.length === 1
      ? stops[0]
      : `linear-gradient(to right, ${stops.join(", ")})`;
  return (
    <div
      className={cn("h-2 w-full rounded-sm", className)}
      style={{ background }}
      role="img"
      aria-label={label}
      data-testid={testId}
    />
  );
}
