import type { CompareChangeType } from "@/lib/api/compare";

/**
 * Deterministic change identity used by the fixture backend: a 64-bit FNV-1a
 * hash over entity IRI, change type, property, language, and value. The API
 * computes its own stable hash; the web only treats `change_id` as opaque.
 */
export function changeId(
  entityIri: string,
  changeType: CompareChangeType,
  property: string | null,
  language: string | null,
  value: string | null,
) {
  const input = [entityIri, changeType, property ?? "", language ?? "", value ?? ""].join("\u001f");
  let hash = 0xcbf29ce484222325n;
  const prime = 0x100000001b3n;
  const mask = 0xffffffffffffffffn;
  for (const byte of new TextEncoder().encode(input)) {
    hash ^= BigInt(byte);
    hash = (hash * prime) & mask;
  }
  return `chg_${hash.toString(16).padStart(16, "0")}`;
}
