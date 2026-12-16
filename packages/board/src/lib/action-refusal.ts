type ActionCall = { reason?: string; event?: Event | undefined } | undefined

/** Why an action didn't run: the app's callback refused it, or the component's state doesn't offer it now. */
type ActionRefusalKind = "refused" | "unavailable"

/**
 * What `parseActionRefusal` reads back from a failed step: the action, why, and the sentence without its tag.
 * `reason` is there only when the error itself is at hand: the bridge keeps a step's message alone.
 */
type ActionRefusal = { action: string; kind: ActionRefusalKind; text: string; reason: string | undefined }

/** A refusal in fields, for an agent or code to read without parsing the sentence. */
type ActionRefusalDetail = { action: string; code: ActionRefusalKind; reason: string | undefined }

/** Words "`action` isn't available: `reason`." in the app's language; `reason` comes without its full stop. */
type UnavailableWording = { unavailable: (action: string, reason: string) => string }

// Workaround: UI SDK's bridge (0.1.0-beta.25) keeps only `error.message` in a failed step, locally and over WebMCP, so the
// identity travels as a tag at the end of the message, where the bridge's own prefix for a rejected promise can't
// displace it.
const refusalTag = /\s*\[(refused|unavailable):([^\]\s]+)\]\s*$/

const tagged = (text: string, kind: ActionRefusalKind, action: string) => `${text} [${kind}:${action}]`

/**
 * Thrown by a component's action that was called with no press behind it (an agent's step, a controller, app code)
 * and didn't run. UI SDK's bridge reports `ok: true` for any action that returns, so a throw is what fails the
 * agent's step with `message`, which ends with `[refused:start]` or `[unavailable:start]` for `parseActionRefusal`.
 */
class ActionRefusedError extends Error {
  override name = "ActionRefusedError"
  readonly action: string
  readonly kind: ActionRefusalKind
  /** The sentence for people, without the tag: `start was refused by the app.` */
  readonly text: string
  /** Why, without the full stop, when the sentence was built around one. */
  readonly reason: string | undefined

  constructor(action: string, kind: ActionRefusalKind, text: string, reason?: string) {
    super(tagged(text, kind, action))
    this.action = action
    this.kind = kind
    this.text = text
    this.reason = reason
  }

  get refusal(): ActionRefusalDetail {
    return { action: this.action, code: this.kind, reason: this.reason }
  }

  toJSON(): ActionRefusalDetail & { message: string } {
    return { ...this.refusal, message: this.message }
  }
}

const isKind = (value: unknown): value is ActionRefusalKind => value === "refused" || value === "unavailable"

function refusalFields(failure: object): ActionRefusal | null {
  if (!("refusal" in failure) || !("text" in failure) || typeof failure.text !== "string") return null
  const detail = failure.refusal
  if (typeof detail !== "object" || detail === null) return null
  if (!("action" in detail) || typeof detail.action !== "string" || !("code" in detail) || !isKind(detail.code))
    return null
  const reason = "reason" in detail && typeof detail.reason === "string" ? detail.reason : undefined
  return { action: detail.action, kind: detail.code, text: failure.text, reason }
}

/**
 * Tells an `ActionRefusedError` from any other failure where only its message survived: an agent step's
 * `result.error` (from `agent.act()` or the WebMCP `act` tool), its `message`, or the error itself. Returns `null`
 * for anything else, a redacted step included.
 */
function parseActionRefusal(failure: unknown): ActionRefusal | null {
  const fields = typeof failure === "object" && failure !== null ? refusalFields(failure) : null
  if (fields) return fields
  const message =
    typeof failure === "string"
      ? failure
      : typeof failure === "object" && failure !== null && "message" in failure && typeof failure.message === "string"
        ? failure.message
        : undefined
  const match = message === undefined ? null : refusalTag.exec(message)
  if (!match || message === undefined) return null
  return {
    action: match[2] ?? "",
    kind: match[1] === "refused" ? "refused" : "unavailable",
    text: message.slice(0, match.index),
    reason: undefined,
  }
}

const sentenceEnd = /[.!?…]\s*$/u

const isImperative = (call: ActionCall) => !call?.event && (call?.reason ?? "imperative") === "imperative"

/**
 * An action that can't run: returns `false` for a person's press, which the interface didn't offer anyway, and throws
 * for any other call. `why` finishes the sentence after the action's name: `isn't available while listening`.
 */
function unavailable(action: string, why: string): never
function unavailable(action: string, why: string, call: ActionCall): false
function unavailable(action: string, why: string, call?: ActionCall): false {
  if (isImperative(call)) throw new ActionRefusedError(action, "unavailable", `${action} ${why}.`)
  return false
}

/**
 * An action whose state doesn't offer it, with the reason the app gave (a permission rule's, often in the app's
 * language): `wording` puts it in a sentence in the same language, and the English one stands in without it.
 */
function unavailableBecause(action: string, reason: string, wording?: UnavailableWording): never
function unavailableBecause(
  action: string,
  reason: string,
  wording: UnavailableWording | undefined,
  call: ActionCall,
): false
function unavailableBecause(action: string, reason: string, wording?: UnavailableWording, call?: ActionCall): false {
  if (!isImperative(call)) return false
  const why = reason.trim().replace(sentenceEnd, "")
  const text = wording ? wording.unavailable(action, why) : `${action} isn't available: ${why}.`
  throw new ActionRefusedError(action, "unavailable", text, why)
}

/**
 * Settles what `createChange` or `!dispatch(...)` returned: `true` stays, and a change the app cancelled through
 * `details.cancel()` returns `false` for a person's press and throws for any other call.
 */
function settled<Result>(result: Result | false, action: string): Result
function settled<Result>(result: Result | false, action: string, call: ActionCall): Result | false
function settled<Result>(result: Result | false, action: string, call?: ActionCall): Result | false {
  if (result !== false) return result
  if (isImperative(call)) throw new ActionRefusedError(action, "refused", `${action} was refused by the app.`)
  return false
}

export { ActionRefusedError, parseActionRefusal, settled, unavailable, unavailableBecause }
export type { ActionCall, ActionRefusal, ActionRefusalDetail, ActionRefusalKind, UnavailableWording }
