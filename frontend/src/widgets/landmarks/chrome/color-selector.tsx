import { type ComponentPropsWithRef, createContext, useContext, useId, useState } from "react";

import { Input } from "@/components/ui/input";
import { cn } from "@/lib/utils";

type ColorSelectorContextValue = {
  value: string;
  select: (value: string) => void;
  name: string;
  disabled: boolean;
};

const ColorSelectorContext = createContext<ColorSelectorContextValue | null>(null);

export function ColorSelector({
  value,
  defaultValue = "",
  onValueChange,
  name,
  disabled = false,
  className,
  children,
  ...props
}: Omit<ComponentPropsWithRef<"fieldset">, "onChange" | "defaultValue"> & {
  value?: string;
  defaultValue?: string;
  onValueChange?: (value: string) => void;
  name?: string;
}) {
  const id = useId();
  const [internal, setInternal] = useState(defaultValue);
  const current = value ?? internal;
  return (
    <ColorSelectorContext.Provider
      value={{
        value: current,
        select: (next) => {
          if (next === current) return;
          if (value === undefined) setInternal(next);
          onValueChange?.(next);
        },
        name: name ?? id,
        disabled,
      }}
    >
      <fieldset
        {...props}
        disabled={disabled}
        className={cn("min-w-0 border-0", className)}
        style={{ padding: 0, margin: 0, ...props.style }}
      >
        {children}
      </fieldset>
    </ColorSelectorContext.Provider>
  );
}

export function ColorSelectorList({ className, ...props }: ComponentPropsWithRef<"div">) {
  return <div {...props} className={cn("landmarks-channel-color-list", className)} />;
}

export function ColorSelectorItem({
  value,
  color,
  label,
  disabled = false,
  className,
  onChange,
  ...props
}: Omit<ComponentPropsWithRef<"input">, "type" | "value" | "children" | "size"> & {
  value: string;
  color: string;
  label: string;
}) {
  const context = useContext(ColorSelectorContext);
  if (!context) throw new Error("ColorSelectorItem must be used within ColorSelector");
  const selected = context.value === value;
  const unavailable = disabled || context.disabled;
  return (
    <label
      tabIndex={-1}
      data-checked={selected ? "true" : "false"}
      className={cn(
        "landmarks-channel-color-option relative",
        unavailable ? "cursor-not-allowed opacity-40" : "cursor-pointer",
      )}
    >
      <Input
        {...props}
        type="radio"
        name={context.name}
        value={value}
        checked={selected}
        disabled={unavailable}
        aria-label={label}
        onChange={(event) => {
          onChange?.(event);
          if (!event.defaultPrevented) context.select(value);
        }}
        className="absolute inset-0 z-10 m-0 h-full w-full cursor-pointer border-0 opacity-0 shadow-none"
      />
      <span
        aria-hidden
        className={cn("landmarks-channel-color-swatch", className)}
        style={{ backgroundColor: color }}
      />
      <span className="min-w-0 truncate">{label}</span>
    </label>
  );
}
