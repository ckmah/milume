import { forwardRef, type CSSProperties, type ReactNode } from "react";

type RiseProps = {
  show?: boolean;
  inert?: boolean;
  className?: string;
  style?: CSSProperties;
  id?: string;
  role?: string;
  children?: ReactNode;
  "data-testid"?: string;
  "aria-hidden"?: boolean | "true" | "false";
};

export const Rise = forwardRef<HTMLDivElement, RiseProps>(function Rise(
  { show = true, children, ...props },
  ref,
) {
  if (!show) return null;
  return (
    <div ref={ref} {...props}>
      {children}
    </div>
  );
});
