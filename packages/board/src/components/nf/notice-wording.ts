import type { Tone } from "@/lib/tone";

/** What the board shows of a message to a coordinator: a task notice, or a message of answers. */
interface DeliveryState {
  readonly state: string;
  readonly delivery: string | null;
  readonly reason: string | null;
}

const NOTIFIED = "Coordinator notified";
const NOTIFIED_QUEUED = "Coordinator notified (queued after its current turn)";
const NOTIFYING = "Notifying coordinator…";
const NO_COORDINATOR = "no coordinator registered — run `nf coordinator register`";
const MISSED_DEADLINE = "it was not delivered within 24 hours";
const NOT_DELIVERED = "it was not delivered";

const isWaiting = (shown: DeliveryState): boolean =>
  shown.state === "pending" || shown.state === "sending";

/** A failed or expired message is the only one a person sends again; the rest are on their way. */
const mayRetry = (shown: DeliveryState): boolean =>
  shown.state === "failed" || shown.state === "expired";

const notNotifiedReason = (shown: DeliveryState): string => {
  if (shown.reason !== null) return shown.reason;
  if (shown.state === "no_coordinator") return NO_COORDINATOR;
  return shown.state === "expired" ? MISSED_DEADLINE : NOT_DELIVERED;
};

/** The one line the board shows for a message to a coordinator, in the design's wording. */
function deliveryText(shown: DeliveryState): string {
  if (shown.state === "sent") return shown.delivery === "queued" ? NOTIFIED_QUEUED : NOTIFIED;
  if (isWaiting(shown)) return NOTIFYING;
  return `Not notified: ${notNotifiedReason(shown)}`;
}

function deliveryTone(shown: DeliveryState): Tone {
  if (shown.state === "sent") return "success";
  return isWaiting(shown) ? "info" : "warning";
}

/** A plain-text line shows its state in the text's own colour. */
const deliveryLineTone = (shown: DeliveryState): string | undefined => {
  if (shown.state === "sent") return undefined;
  return isWaiting(shown) ? "text-muted-foreground" : "text-warning";
};

export { deliveryLineTone, deliveryText, deliveryTone, isWaiting, mayRetry };
export type { DeliveryState };
