import * as Effect from "effect/Effect";
import { gitTextOrNull, nulFields } from "./git-read.ts";

const PATH_BATCH = 100;

/** The changed paths `.gitattributes` marks `linguist-generated`, read by git's own rules. */
export const generatedPaths = Effect.fn("Git.generatedPaths")(function* (
  root: string,
  paths: readonly string[],
) {
  const generated = new Set<string>();
  for (let at = 0; at < paths.length; at += PATH_BATCH) {
    const text = yield* gitTextOrNull(root, [
      "check-attr",
      "-z",
      "linguist-generated",
      "--",
      ...paths.slice(at, at + PATH_BATCH),
    ]);
    const fields = nulFields(text ?? "");
    for (let field = 0; field + 2 < fields.length; field += 3) {
      const path = fields[field] ?? "";
      const value = fields[field + 2] ?? "";
      if (value === "unspecified" || value === "unset") continue;
      generated.add(path);
    }
  }
  return generated;
});
