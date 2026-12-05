import type { CompareDecision, CompareItem, DecisionPreview, Orphan, OrphanCascade, OrphanParentSuggestion, OrphanPolicy } from "@/lib/api/compare";
import { ApiError } from "@/lib/api/client";
import { countLabel, nameList } from "./format";

/**
 * The rules behind the "classes left without a parent" dialog: which policies
 * a set of orphans allows, which one the dialog recommends, what each write
 * will count, and the words for all of it. The dialog and the review session
 * both read this file, so the button's count is the count the write sends.
 */

/** `reject`: a rejection strands child classes. `accept`: the reviewer accepts a class whose parent was rejected. */
export type OrphanGuard = "reject" | "accept";

export interface OrphanChoice {
  policy: OrphanPolicy;
  /** With `reparent`: one parent for every class. Omit to use each class's suggested parent. */
  parent?: string;
  /** Use this policy for the rest of the review without asking. */
  remember?: boolean;
  /** `reject_descendants` only: the reviewer saw that the cascade overturns changes they accepted. */
  overwrite?: boolean;
}

/** The cascade counts a 409 `orphans_need_decision` carries, when the API sends them. */
export function cascadeOfError(error: unknown): OrphanCascade | undefined {
  if (!orphansNeedingDecision(error)) return undefined;
  return readCascade(((error as ApiError).detail as { cascade?: unknown }).cascade);
}

/** The cascade a 409 `count_mismatch` carries when "reject children too" needs `overwrite: true`. */
export function cascadeRefused(error: unknown): OrphanCascade | undefined {
  if (!(error instanceof ApiError) || error.status !== 409) return undefined;
  const detail = error.detail as { code?: unknown; cascade?: unknown } | null;
  if (!detail || typeof detail !== "object" || detail.code !== "count_mismatch") return undefined;
  const cascade = readCascade(detail.cascade);
  return cascade && cascadeOverturns(cascade) > 0 ? cascade : undefined;
}

/** Accept only a well-formed cascade; anything else reads as "not reported". */
export function readCascade(value: unknown): OrphanCascade | undefined {
  if (!value || typeof value !== "object") return undefined;
  const { changes, will_overwrite } = value as { changes?: unknown; will_overwrite?: { accepted?: unknown; rejected?: unknown } };
  if (typeof changes !== "number" || !Number.isFinite(changes) || changes < 0) return undefined;
  const count = (entry: unknown) => (typeof entry === "number" && entry > 0 ? Math.trunc(entry) : 0);
  return { changes: Math.trunc(changes), will_overwrite: { accepted: count(will_overwrite?.accepted), rejected: count(will_overwrite?.rejected) } };
}

/** How many accepted changes "reject the children too" would overturn. */
export const cascadeOverturns = (cascade: OrphanCascade | undefined) => cascade?.will_overwrite?.accepted ?? 0;

/** The line under "Reject children too" when the cascade reverses the reviewer's own acceptances. */
export function overturnNote(cascade: OrphanCascade | undefined) {
  const count = cascadeOverturns(cascade);
  if (!count) return "";
  return count === 1 ? "This also overturns 1 change you accepted." : `This also overturns ${count.toLocaleString("en-US")} changes you accepted.`;
}

/** The orphans a 409 `orphans_need_decision` names. */
export function orphansNeedingDecision(error: unknown): Orphan[] | undefined {
  if (!(error instanceof ApiError) || error.status !== 409 || !error.detail || typeof error.detail !== "object") return undefined;
  const detail = error.detail as { code?: unknown; orphans?: unknown };
  if (detail.code !== "orphans_need_decision" || !Array.isArray(detail.orphans)) return undefined;
  return detail.orphans as Orphan[];
}

/** The message of a 422 `invalid_orphan_parent`. */
export function invalidOrphanParent(error: unknown): string | undefined {
  if (!(error instanceof ApiError) || error.status !== 422 || !error.detail || typeof error.detail !== "object") return undefined;
  const detail = error.detail as { code?: unknown; message?: unknown };
  if (detail.code !== "invalid_orphan_parent") return undefined;
  return typeof detail.message === "string" && detail.message ? detail.message : "That class cannot be the parent. Choose another.";
}

export const allAddedInDraft = (orphans: readonly Orphan[]) => orphans.every((orphan) => orphan.added_in_draft);
export const allHaveSuggestion = (orphans: readonly Orphan[]) => orphans.every((orphan) => orphan.suggested_parents.length > 0);

/**
 * A batch cannot confirm a cascade that overturns accepted changes: on the bulk route `overwrite`
 * belongs to the batch's own decision filter. This is how many acceptances stand in the way.
 */
export function batchOverturns(subject: { kind: "single" | "bulk"; cascade?: OrphanCascade; confirmation?: { overwrite: boolean } }) {
  return subject.kind === "bulk" && !subject.confirmation?.overwrite ? cascadeOverturns(subject.cascade) : 0;
}

/** The policies the API will take for these orphans. An accept resolves only by moving the class. */
export function allowedPolicies(orphans: readonly Orphan[], guard: OrphanGuard, blockedOverturns = 0): OrphanPolicy[] {
  if (guard === "accept") return ["reparent"];
  return allAddedInDraft(orphans) && !blockedOverturns ? ["reject_descendants", "reparent", "leave_undecided"] : ["reparent", "leave_undecided"];
}

/**
 * The option the dialog preselects. Classes the draft added under the rejected
 * class go with it; a class the ontology already holds must keep a parent.
 */
export function recommendedPolicy(orphans: readonly Orphan[], guard: OrphanGuard, blockedOverturns = 0): OrphanPolicy {
  if (guard === "reject" && blockedOverturns && allAddedInDraft(orphans)) return "leave_undecided";
  return guard === "reject" && allAddedInDraft(orphans) ? "reject_descendants" : "reparent";
}

/** Whether a remembered policy can answer for these orphans without asking. */
export function rememberedApplies(
  policy: OrphanPolicy | undefined, orphans: readonly Orphan[], guard: OrphanGuard, cascade?: OrphanCascade,
): policy is OrphanPolicy {
  if (!policy || guard !== "reject" || !allowedPolicies(orphans, guard).includes(policy)) return false;
  // Overturning an acceptance is never silent: the reviewer sees the count first.
  if (policy === "reject_descendants" && cascadeOverturns(cascade) > 0) return false;
  // "Use each class's suggested parent" needs a suggestion for every class.
  return policy !== "reparent" || allHaveSuggestion(orphans);
}

/** Every distinct suggested parent, first suggestions first. */
export function parentChoices(orphans: readonly Orphan[]): OrphanParentSuggestion[] {
  const seen = new Map<string, OrphanParentSuggestion>();
  const depth = Math.max(0, ...orphans.map((orphan) => orphan.suggested_parents.length));
  for (let index = 0; index < depth; index += 1) {
    for (const orphan of orphans) {
      const suggestion = orphan.suggested_parents[index];
      if (suggestion && !seen.has(suggestion.iri)) seen.set(suggestion.iri, suggestion);
    }
  }
  return [...seen.values()];
}

/** The one parent every orphan's first suggestion names, when they agree. */
export function sharedSuggestion(orphans: readonly Orphan[]): OrphanParentSuggestion | undefined {
  const first = orphans[0]?.suggested_parents[0];
  return first && orphans.every((orphan) => orphan.suggested_parents[0]?.iri === first.iri) ? first : undefined;
}

export interface OrphanWriteCount {
  /** Changes the write will decide; `undefined` when no preview is at hand. */
  changes: number | undefined;
  /** False when descendants add changes the preview does not list. */
  exact: boolean;
}

/**
 * How many changes a policy's write decides. The preview's `will_change`
 * already counts the closure, and an orphan's own link to the rejected class
 * sits in that closure, so it is never added twice.
 */
export function orphanWriteCount(
  policy: OrphanPolicy,
  orphans: readonly Orphan[],
  preview: Pick<DecisionPreview, "will_change" | "closure"> | undefined,
  selected: readonly string[] = [],
  cascade?: OrphanCascade,
): OrphanWriteCount {
  if (!preview) return { changes: undefined, exact: false };
  if (policy !== "reject_descendants") return { changes: preview.will_change, exact: true };
  // The API's own cascade count, when it reports one, covers the subclasses too.
  if (cascade) return { changes: preview.will_change + cascade.changes, exact: true };
  const counted = new Set([...selected, ...preview.closure.map(({ change_id }) => change_id)]);
  let extra = 0;
  for (const orphan of orphans) {
    for (const id of orphan.change_ids) {
      if (!counted.has(id)) { counted.add(id); extra += 1; }
    }
  }
  return { changes: preview.will_change + extra, exact: orphans.every((orphan) => orphan.descendant_count === 0) };
}

const classes = (count: number) => countLabel(count, "class", "classes");

/** "Gecko", "Gecko and Iguana", "Gecko, Iguana, and Skink". */
export function nameSeries(names: readonly string[]) {
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(", ")}, and ${names[names.length - 1]}`;
}

export const ORPHAN_LIST_LIMIT = 6;

export interface OrphanSubject {
  guard: OrphanGuard;
  kind: "single" | "bulk";
  orphans: readonly Orphan[];
  /** Single: the change the reviewer acted on. */
  item?: Pick<CompareItem, "entity" | "change_type">;
  /** Accept guard: labels of the rejected parents, when known. */
  rejectedParents?: readonly string[];
  /** `choose_parent`: the reviewer asked to move a "Needs parent" class, rather than accepting a change. */
  intent?: "choose_parent";
}

export function orphanTitle({ guard, kind, orphans, item, rejectedParents = [], intent }: OrphanSubject) {
  if (intent === "choose_parent" && orphans.length === 1) return `Choose a parent for ${orphans[0].label}`;
  const count = orphans.length;
  if (guard === "accept") {
    const parents = nameSeries(rejectedParents);
    if (count === 1) {
      return parents
        ? `${orphans[0].label}’s parent, ${parents}, was rejected`
        : `${orphans[0].label}’s only parent was rejected`;
    }
    return `Parents of ${classes(count)} were rejected`;
  }
  const leaves = `leaves ${classes(count)} without a parent`;
  if (kind === "single" && item?.change_type === "entity_added" && item.entity.label) return `Rejecting ${item.entity.label} ${leaves}`;
  return kind === "bulk" ? `Rejecting these changes ${leaves}` : `Rejecting this change ${leaves}`;
}

/** One row of the orphan list: "Gecko" or "Gecko, with 3 subclasses". */
export function orphanLine(orphan: Pick<Orphan, "label" | "descendant_count">) {
  return orphan.descendant_count > 0 ? `${orphan.label}, with ${countLabel(orphan.descendant_count, "subclass", "subclasses")}` : orphan.label;
}

export const POLICY_LABELS: Record<OrphanPolicy, string> = {
  reject_descendants: "Reject children too",
  reparent: "Keep and move under…",
  leave_undecided: "Decide later",
};

export function policyDescription(policy: OrphanPolicy, orphans: readonly Orphan[]) {
  const many = orphans.length !== 1;
  if (policy === "reject_descendants") {
    const below = orphans.some((orphan) => orphan.descendant_count > 0) ? " and the draft's classes under them" : "";
    return `Rejects ${many ? "these classes" : "this class"}${below}, with every change the draft makes to them.`;
  }
  if (policy === "reparent") {
    return many
      ? "Keeps these classes. Adds each new parent link to the draft and accepts it with its class. Their other changes stay undecided."
      : "Keeps this class. Adds the new parent link to the draft and accepts it with the class. Its other changes stay undecided.";
  }
  return `Flags ${many ? "these classes" : "this class"} “Needs parent” and keeps ${many ? "them" : "it"} out of the pull request until ${many ? "each has" : "it has"} a parent.`;
}

/** Why the dialog preselects its recommended option, in one line. */
export function recommendationReason(orphans: readonly Orphan[], guard: OrphanGuard, blockedOverturns = 0) {
  if (guard === "accept") return "A class needs a parent to reach the pull request.";
  const existing = orphans.filter((orphan) => !orphan.added_in_draft);
  if (!existing.length && blockedOverturns) return "Nothing you accepted is overturned.";
  if (!existing.length) {
    return orphans.length === 1
      ? "The draft added this class under the one you are rejecting."
      : "The draft added these classes under the one you are rejecting.";
  }
  return `${nameSeries(existing.slice(0, 3).map(({ label }) => label))}${existing.length > 3 ? ", and others," : ""} already ${existing.length === 1 ? "exists" : "exist"} in the ontology and ${existing.length === 1 ? "needs" : "need"} a parent.`;
}

/** Why "Reject children too" is off, or nothing when it is on offer. */
export function rejectChildrenBlocked(orphans: readonly Orphan[], blockedOverturns = 0) {
  const existing = orphans.filter((orphan) => !orphan.added_in_draft);
  if (!existing.length) {
    if (!blockedOverturns) return "";
    return `Not available for a batch: it would overturn ${countLabel(blockedOverturns, "change")} you accepted. Reject the parent class from its own row to confirm that.`;
  }
  return `Not available: ${nameSeries(existing.slice(0, 3).map(({ label }) => label))}${existing.length > 3 ? ", and others," : ""} already ${existing.length === 1 ? "exists" : "exist"} in the ontology, and a review cannot reject an existing class.`;
}

/** The primary button: it names the action and the count the write sends. */
export function orphanConfirmLabel(
  policy: OrphanPolicy, guard: OrphanGuard, orphans: readonly Orphan[], count: OrphanWriteCount,
) {
  const moved = orphans.length === 1 ? orphans[0].label : classes(orphans.length);
  if (guard === "accept") return `Accept and move ${moved}`;
  if (count.changes === undefined) {
    return policy === "reject_descendants" ? "Reject with children" : policy === "reparent" ? `Reject and move ${classes(orphans.length)}` : "Reject and decide later";
  }
  // A move also accepts the kept classes; the button counts what it rejects and names what it moves.
  if (policy === "reparent") return `Reject ${countLabel(count.changes, "change")}, move ${classes(orphans.length)}`;
  // An API that reports no cascade cannot count the subclasses' changes: say so instead of a wrong number.
  if (!count.exact) return `Reject ${count.changes.toLocaleString("en-US")} or more changes`;
  return `Reject ${countLabel(count.changes, "change")}`;
}

/** The orphans by name while they fit, then by count. */
const namedClasses = (orphans: readonly Orphan[]) => orphans.length <= 3 ? nameSeries(orphans.map(({ label }) => label)) : `these ${classes(orphans.length)}`;

/**
 * Exactly what the selected option writes, from the API's preview: the
 * rejection every option shares, then what this option adds to it. The dialog
 * shows these lines under the options and recomputes them on every choice.
 */
export function policyWrites(
  policy: OrphanPolicy,
  subject: Pick<OrphanSubject, "kind" | "orphans">,
  preview: Pick<DecisionPreview, "will_change" | "closure"> | undefined,
  cascade?: OrphanCascade,
): string[] {
  const { kind, orphans } = subject;
  if (!preview) return [];
  const many = orphans.length !== 1;
  const names = namedClasses(orphans);
  const dependents = preview.closure.length;
  const on = dependents ? ` (on ${nameList(preview.closure.map(({ label }) => label))})` : "";
  const rejected = countLabel(preview.will_change, "change");
  const shared = !dependents ? `Rejects ${rejected}.`
    : kind === "single" && preview.will_change - dependents === 1
      ? `Rejects ${rejected}: this one and ${dependents.toLocaleString("en-US")} that ${dependents === 1 ? "depends" : "depend"} on it${on}.`
      : `Rejects ${rejected}, ${dependents.toLocaleString("en-US")} of them dependent ${dependents === 1 ? "change" : "changes"}${on}.`;
  if (policy === "reject_descendants") {
    const below = orphans.some((orphan) => orphan.descendant_count > 0) ? " and the draft’s classes under them" : "";
    if (!cascade) return [shared, `Also rejects every change on ${names}${below}.`];
    if (!cascade.changes) return [shared, `Every change on ${names}${below} is already in that count.`];
    return [shared, `Also rejects ${countLabel(cascade.changes, "more change")} on ${names}${below}: ${countLabel(preview.will_change + cascade.changes, "change")} in all.`];
  }
  if (policy === "reparent") {
    return [shared, `Accepts ${names} with ${many ? "their new parent links" : "its new parent link"}, and decides nothing else on ${many ? "them" : "it"}.`];
  }
  return [shared, `Decides nothing else on ${names}; any change you accepted on ${many ? "them" : "it"} goes back to undecided.`];
}

/** What the live region says once the write lands. */
export function orphanAnnouncement(
  choice: Pick<OrphanChoice, "policy">, guard: OrphanGuard, orphans: readonly Orphan[], decision: CompareDecision, updated: number,
) {
  const names = orphans.length <= 3 ? nameSeries(orphans.map(({ label }) => label)) : classes(orphans.length);
  const wrote = countLabel(updated, "change");
  if (guard === "accept" || decision === "accepted") return `Accepted and moved ${names}. ${wrote} decided.`;
  if (choice.policy === "reject_descendants") return `Rejected ${wrote}, including ${names}.`;
  if (choice.policy === "reparent") return `Rejected ${wrote} and moved ${names} to a new parent.`;
  return `Rejected ${wrote}. ${names} ${orphans.length === 1 ? "needs" : "need"} a parent before ${orphans.length === 1 ? "it reaches" : "they reach"} the pull request.`;
}

/** "2 classes need a parent" for the review bar and the pull request notice. */
export function needsParentLabel(count: number) {
  return count === 1 ? "1 class needs a parent" : `${count.toLocaleString("en-US")} classes need a parent`;
}

/** What the reviewer reads after apply left parentless classes out. */
export function leftOutNeedsParent(count: number) {
  return count === 1
    ? "1 class was left out because it has no parent."
    : `${count.toLocaleString("en-US")} classes were left out because they have no parent.`;
}
