import { Check, CornerDownRight, CornerUpRight, Minus, Pencil, Plus, Sparkles, Unlink, X, type LucideIcon } from "lucide-react";
import type { ReviewRowInfo, ReviewRowStatus } from "@/lib/ontology/types";
import { cn } from "@/lib/utils";

/**
 * The review tree's marker vocabulary (R8). Every status has its own glyph and
 * its own box, so a mark reads without colour: a solid square adds, a ring
 * edits, a notched arrow moves, and a dashed box is a ghost of what was there.
 */
const MARKERS: Record<Exclude<ReviewRowStatus, "unchanged">, { label: string; Icon: LucideIcon; box: string }> = {
  added: {
    label: "Added",
    Icon: Plus,
    box: "rounded-[3px] bg-emerald-700 text-white dark:bg-emerald-500 dark:text-emerald-950",
  },
  changed: {
    label: "Changed",
    Icon: Pencil,
    box: "rounded-full text-blue-700 ring-[1.5px] ring-inset ring-blue-700 dark:text-blue-300 dark:ring-blue-300",
  },
  moved: {
    label: "Moved here",
    Icon: CornerDownRight,
    box: "rounded-[3px] bg-amber-200 text-amber-950 ring-1 ring-inset ring-amber-700 dark:bg-amber-900/60 dark:text-amber-100 dark:ring-amber-400",
  },
  moved_from: {
    label: "Moved away",
    Icon: CornerUpRight,
    box: "rounded-[3px] border border-dashed border-slate-500 text-slate-600 dark:border-slate-400 dark:text-slate-300",
  },
  removed: {
    label: "Removed",
    Icon: Minus,
    box: "rounded-[3px] border border-dashed border-red-700 text-red-700 dark:border-red-400 dark:text-red-400",
  },
};

const list = (names: string[]) => names.join(" and ");

/** "moved from Payment", "moved to Contract", or nothing. */
export function reviewMoveText(info: ReviewRowInfo) {
  if (info.status === "moved" && info.movedFrom.length) return `moved from ${list(info.movedFrom)}`;
  if (info.status === "moved_from" && info.movedTo.length) return `moved to ${list(info.movedTo)}`;
  return "";
}

const changes = (count: number) => `${count.toLocaleString("en-US")} ${count === 1 ? "change" : "changes"}`;

/** What the count column says about a row, in words. */
export function reviewCountText(info: ReviewRowInfo, hasChildren: boolean, noun: PassageNoun = "class") {
  const { accepted = 0, rejected = 0 } = info;
  const split = accepted + rejected > 0 ? `: ${accepted.toLocaleString("en-US")} accepted, ${rejected.toLocaleString("en-US")} rejected` : "";
  const where = hasChildren ? " in this branch" : "";
  if (info.undecided > 0) return `${changes(info.undecided)} undecided${where}${split && `; decided so far${split}`}`;
  if (info.matching > 0) return `All ${changes(info.matching)} decided${where}${split}`;
  // The old place of a moved class carries no changes of its own; its row already says where the class went.
  if (info.status === "moved_from") return "";
  // A branch with nothing to decide is open only because a class moved out of it.
  return hasChildren ? passageText(noun) : "Decided";
}

export type PassageNoun = "class" | "property";

/** Why a branch with no changes of its own is in the review tree. */
export const passageText = (noun: PassageNoun = "class") => `No changes here; a ${noun} moved out of this branch`;
export const PASSAGE = passageText();

/** The row's full accessible name: every mark and count a sighted reviewer sees. */
export function reviewRowLabel(label: string, info: ReviewRowInfo, hasChildren: boolean, noun: PassageNoun = "class") {
  const status = info.status === "unchanged" ? null
    : info.status === "moved" ? reviewMoveText(info) || "moved here"
    : info.status === "moved_from" ? `no longer here, ${reviewMoveText(info) || "moved away"}`
    : info.status === "removed" ? "removed in this draft"
    : MARKERS[info.status].label.toLowerCase();
  return [label, status, info.ai && "AI proposal", needsParentText(info).toLowerCase(), reviewCountText(info, hasChildren, noun).toLowerCase()].filter(Boolean).join(", ");
}

/** "Needs parent" on a flagged class; "2 classes here need a parent" on a branch that holds some. */
export function needsParentText(info: ReviewRowInfo) {
  const count = info.needsParent ?? 0;
  if (!count) return "";
  if (info.selfNeedsParent && count === 1) return "Needs parent";
  const below = info.selfNeedsParent ? count - 1 : count;
  const inside = below === 1 ? "1 class here needs a parent" : `${below.toLocaleString("en-US")} classes here need a parent`;
  return info.selfNeedsParent ? `Needs parent; ${inside}` : inside;
}

/**
 * A solid mark on the class that needs a parent; an outlined one on the branches above it.
 * The mark is a glyph with its words in the name and tooltip: at the tree's width, written
 * words pushed the class's own label out of the row.
 */
export function ReviewNeedsParentMark({ info }: { info: ReviewRowInfo }) {
  const text = needsParentText(info);
  if (!text) return null;
  return (
    <span role="img" aria-label={text} title={text} data-testid="review-row-needs-parent" className={cn(
      "flex h-4 w-4 shrink-0 items-center justify-center rounded-[3px]",
      info.selfNeedsParent
        ? "bg-amber-200 text-amber-950 ring-1 ring-inset ring-amber-700 dark:bg-amber-900/60 dark:text-amber-100 dark:ring-amber-400"
        : "text-amber-800 dark:text-amber-300",
    )}>
      <Unlink aria-hidden="true" strokeWidth={2.5} className="h-3 w-3" />
    </span>
  );
}

/** The status glyph, drawn before the label. Unchanged ancestors draw nothing. */
export function ReviewStatusMark({ info }: { info: ReviewRowInfo }) {
  if (info.status === "unchanged") return null;
  const { label, Icon, box } = MARKERS[info.status];
  return (
    <span role="img" aria-label={label} title={label} data-review-status={info.status} className={cn("flex h-4 w-4 shrink-0 items-center justify-center", box)}>
      <Icon aria-hidden="true" strokeWidth={3} className={info.status === "changed" ? "h-2 w-2" : "h-3 w-3"} />
    </span>
  );
}

export function ReviewAiMark() {
  return <Sparkles role="img" aria-hidden={false} aria-label="AI proposal" className="h-3.5 w-3.5 shrink-0 text-purple-700 dark:text-purple-300" />;
}

/**
 * The count column. A solid pill means this row itself has undecided changes;
 * an outlined pill means they sit further down; a check means nothing is left.
 */
export function ReviewCount({ info, hasChildren, noun = "class" }: { info: ReviewRowInfo; hasChildren: boolean; noun?: PassageNoun }) {
  const text = reviewCountText(info, hasChildren, noun);
  if (!text) return null;
  if (text === passageText(noun)) {
    // The ghost's dashed box, empty: this row holds only the old place of a moved class.
    return (
      <span role="img" aria-label={text} title={text} data-testid="review-row-passage" className="flex h-5 min-w-6 shrink-0 items-center justify-center">
        <span className="flex h-4 w-4 items-center justify-center rounded-[3px] border border-dashed border-slate-500 text-slate-600 dark:border-slate-400 dark:text-slate-300">
          <CornerUpRight aria-hidden="true" strokeWidth={3} className="h-2.5 w-2.5" />
        </span>
      </span>
    );
  }
  if (info.undecided === 0) {
    const { accepted = 0, rejected = 0 } = info;
    // A check says every change here is accepted; rejections show their own count beside it.
    return (
      <span role="img" aria-label={text} title={text} data-testid="review-row-decided" className="flex h-5 shrink-0 items-center justify-center gap-1 text-[11px] font-semibold leading-none tabular-nums">
        {(accepted > 0 || rejected === 0) && (
          <span data-testid="review-row-accepted" className="flex items-center gap-0.5 text-emerald-700 dark:text-emerald-400">
            <Check aria-hidden="true" strokeWidth={3} className="h-3.5 w-3.5" />
            {rejected > 0 && accepted.toLocaleString("en-US")}
          </span>
        )}
        {rejected > 0 && (
          <span data-testid="review-row-rejected" className="flex items-center gap-0.5 text-rose-700 dark:text-rose-400">
            <X aria-hidden="true" strokeWidth={3} className="h-3.5 w-3.5" />
            {rejected.toLocaleString("en-US")}
          </span>
        )}
      </span>
    );
  }
  return (
    <span
      role="img"
      aria-label={text}
      title={text}
      data-testid="review-row-count"
      className={cn(
        "flex h-5 min-w-6 shrink-0 items-center justify-center rounded-full px-1.5 text-[11px] font-semibold leading-none tabular-nums",
        info.selfUndecided > 0
          ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900"
          : "text-slate-700 ring-1 ring-inset ring-slate-400 dark:text-slate-200 dark:ring-slate-500",
      )}
    >
      {info.undecided > 9999 ? `${Math.floor(info.undecided / 1000)}k` : info.undecided.toLocaleString("en-US")}
    </span>
  );
}
