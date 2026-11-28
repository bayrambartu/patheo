import * as React from "react";
import { cn } from "cn";

/**
 * Plain <select> styled like <Input>. A native select submits with the form,
 * works without JavaScript and is fully accessible, so it is the right tool for
 * short fixed lists.
 */
export function NativeSelect({
  className,
  ...props
}: React.ComponentProps<"select">) {
  return (
    <select
      data-slot="native-select"
      className={cn(
        "h-8 w-full min-w-0 rounded-lg border border-input bg-transparent px-2 text-base outline-none transition-colors focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50 aria-invalid:border-destructive md:text-sm dark:bg-input/30 [&>option]:bg-background [&>option]:text-foreground",
        className,
      )}
      {...props}
    />
  );
}
