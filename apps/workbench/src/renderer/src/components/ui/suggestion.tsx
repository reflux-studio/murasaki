import type * as React from "react";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";

function Suggestions({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="suggestions"
      className={cn(
        "flex w-full items-center gap-1.5 overflow-x-auto pb-1 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden",
        className,
      )}
      {...props}
    />
  );
}

function Suggestion({
  suggestion,
  onSelect,
  className,
  children,
  variant = "outline",
  size = "xs",
  type = "button",
  onClick,
  ...props
}: Omit<React.ComponentProps<typeof Button>, "onClick" | "onSelect"> & {
  suggestion: string;
  onSelect?: (suggestion: string) => void;
  onClick?: (e: React.MouseEvent<HTMLButtonElement>) => void;
}) {
  return (
    <Button
      type={type}
      variant={variant}
      size={size}
      data-slot="suggestion"
      className={cn(
        "shrink-0 rounded-full bg-card/80 text-foreground/85 hover:bg-accent hover:text-foreground",
        className,
      )}
      onClick={(e) => {
        onSelect?.(suggestion);
        onClick?.(e);
      }}
      {...props}
    >
      {children ?? suggestion}
    </Button>
  );
}

export { Suggestion, Suggestions };
