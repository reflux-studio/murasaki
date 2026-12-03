import type * as React from "react";
import { cn } from "@/lib/utils";

export function Kbd({ className, children, ...props }: React.ComponentProps<"kbd">) {
  return (
    <kbd
      data-slot="kbd"
      className={cn(
        "inline-flex min-h-[20px] items-center justify-center gap-0.5 rounded-[5px] border border-border/80 bg-muted/65 px-1.5 font-sans text-[12px] leading-none font-medium tracking-tight text-muted-foreground shadow-[0_1px_0_rgba(0,0,0,0.06)] select-none",
        className,
      )}
      {...props}
    >
      {children}
    </kbd>
  );
}
