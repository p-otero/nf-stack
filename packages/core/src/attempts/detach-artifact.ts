import { isAbsolute, join, relative, resolve } from "node:path";
import * as Effect from "effect/Effect";
import type { ActorRole, AttemptAttachment } from "@nf/contracts";
import { text } from "../domain/validate.ts";
import { TaskStore } from "../persistence/task-store.persistence.ts";
import { removeFile } from "../system/files.ts";

export interface DetachArtifactInput {
  /** `$NF_HOME`, whose artifact tree is the only place a deleted file may live. */
  home: string;
  /** An attachment id, or a name that takes every theme of that screen with it. */
  reference: string;
  deleteFile?: boolean | undefined;
  actor?: ActorRole | undefined;
}

const insideArtifacts = (home: string, file: string): boolean => {
  const path = relative(resolve(join(home, "artifacts")), resolve(file));
  return path !== "" && !path.startsWith("..") && !isAbsolute(path);
};

export const detachArtifact = Effect.fn("Attachments.detachArtifact")(function* (
  projectId: string,
  attemptKey: string,
  input: DetachArtifactInput,
) {
  const store = yield* TaskStore;
  const reference = yield* text("attachment", input.reference);
  const removed: readonly AttemptAttachment[] = yield* store.removeAttachments(
    projectId,
    attemptKey,
    reference,
    input.actor,
  );
  if (input.deleteFile !== true) return removed;
  for (const attachment of removed) {
    if (!insideArtifacts(input.home, attachment.path)) continue;
    yield* Effect.sync(() => removeFile(attachment.path));
  }
  return removed;
});
