interface AcceptanceRef {
  readonly position: number;
  readonly text: string;
}

/** `#1 (it builds), #2 (it ships)`: the items a refusal or a note names. */
export function acceptanceRefs(items: readonly AcceptanceRef[]): string {
  return items.map((item) => `#${String(item.position)} (${item.text})`).join(", ");
}
