import { readdirSync } from "node:fs";
import { join } from "node:path";

/** Where a file of a package is, whichever of its folders holds it. */
export function sourceFile(root, name) {
  const found = readdirSync(root, { recursive: true }).filter((path) => path.split(/[\\/]/).at(-1) === name);
  if (found.length !== 1) throw Error(`${root} has ${found.length} files called ${name}`);
  return join(root, found[0]);
}
