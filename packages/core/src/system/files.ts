import { unlinkSync } from "node:fs";

const isMissing = (error: unknown): boolean =>
  typeof error === "object" && error !== null && "code" in error && error.code === "ENOENT";

/** Not `rmSync`: on Windows, Node 24.13 silently keeps a file whose path is not ASCII. */
export function removeFile(path: string): void {
  try {
    unlinkSync(path);
  } catch (error) {
    if (!isMissing(error)) throw error;
  }
}
