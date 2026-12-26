import { Checkbox as Primitive } from "radix-ui";
import type { ComponentProps } from "react";
import { cn } from "../../lib";
import { Icon } from "../icons";

export function Checkbox({ className, ...props }: ComponentProps<typeof Primitive.Root>) {
  return <Primitive.Root className={cn("flex h-4 w-4 shrink-0 items-center justify-center rounded border border-muted-foreground/60 disabled:opacity-45 data-[state=checked]:border-primary data-[state=indeterminate]:border-primary data-[state=checked]:bg-primary data-[state=indeterminate]:bg-primary data-[state=checked]:text-primary-foreground data-[state=indeterminate]:text-primary-foreground", className)} {...props}>
    <Primitive.Indicator><Icon name={props.checked === "indeterminate" ? "remove" : "check"} className="block text-[14px] font-bold" /></Primitive.Indicator>
  </Primitive.Root>;
}
