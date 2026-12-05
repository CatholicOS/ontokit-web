import { Lock } from "lucide-react";
import { cn } from "@/lib/utils";
import { WITHHELD_NOTE } from "@/lib/people";

/** Explains an empty people list that has non-zero counts, instead of implying nobody took part. */
export function WithheldNote({ className }: { className?: string }) {
  return (
    <p className={cn("flex items-center gap-1.5 text-sm text-slate-600 dark:text-slate-400", className)}>
      <Lock aria-hidden="true" className="h-3.5 w-3.5 shrink-0" />
      {WITHHELD_NOTE}
    </p>
  );
}
