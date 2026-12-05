import { User } from "lucide-react";
import { cn } from "@/lib/utils";

interface BylineProps {
  /** The person's name, or null when the API withheld it; null renders nothing. */
  name: string | null | undefined;
  className?: string;
  iconClassName?: string;
  textClassName?: string;
}

/** A person's name with the user icon. Renders nothing when no name is available. */
export function Byline({ name, className, iconClassName = "h-3 w-3", textClassName }: BylineProps) {
  if (!name) return null;
  return (
    <span className={cn("flex items-center gap-1", className)}>
      <User aria-hidden="true" className={iconClassName} />
      <span className={textClassName}>{name}</span>
    </span>
  );
}
