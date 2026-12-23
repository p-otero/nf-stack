import { writeFileSync } from "node:fs";
import { sourceFile } from "../../domain/fixtures/source-file.mjs";

// The page is English whatever the machine that records speaks.
for (const name of ["NumberFormat", "DateTimeFormat", "Collator", "RelativeTimeFormat", "ListFormat", "DurationFormat"]) {
  const original = Intl[name];
  const english = function (locale, options) {
    return new original(locale ?? "en", options);
  };
  english.prototype = original.prototype;
  english.supportedLocalesOf = original.supportedLocalesOf;
  Intl[name] = english;
}
const { localeCompare } = String.prototype;
String.prototype.localeCompare = function (that, locale, options) {
  return localeCompare.call(this, that, locale ?? "en", options);
};

const control = /[\u0000-\u001f\u007f-\u00a0\u2028\u2029\u202f\ufeff]/;
const one = (c) =>
  /[\u0000-\u001f\u007f-\u00a0\u2028\u2029\u202f\ufeff"\\$]/.test(c) ? `\\u{${c.codePointAt(0).toString(16)}}` : c;
export const lit = (s) => {
  if (!control.test(s) && !/["\\$]/.test(s)) return `"${s}"`;
  if (!control.test(s) && !s.includes('"##')) return `r##"${s}"##`;
  return `"${[...s].map(one).join("")}"`;
};
export const opt = (value, print = (x) => (typeof x === "string" ? lit(x) : String(x))) =>
  value === null || value === undefined ? ".None" : `.Some(${print(value)})`;
export const list = (items, print = lit) => `[${items.map(print).join(", ")}]`;
export const float = (x) =>
  Number.isNaN(x) ? "std.f64.NAN" : /[.e]/.test(String(x)) ? String(x) : `${Object.is(x, -0) ? "-0" : x}.0`;
export const read = (type, value) => `read<${type}>(${lit(JSON.stringify(value))})`;

/** The value as `nf.contracts.encode` writes it, with `undefined` as the `null` of an option. */
export const wire = (value) => JSON.stringify(value, (_, x) => (x === undefined ? null : x));
export const variant = (s) =>
  `.${s
    .split(/[_-]/)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join("")}`;

/** Collects `[expression, expected text]` rows under test names. */
export function suite(module) {
  const tests = [];
  const shown = (x) => lit(x.length > 90 ? `${[...x].slice(0, 90).join("")}…` : x);
  return {
    test(name, rows, setup = []) {
      const lines = rows.map(
        ([expression, expected]) => `    wrong.push(differs(${shown(expression)}, ${expression}, ${lit(String(expected))}))`,
      );
      tests.push(
        `test ${JSON.stringify(name)} {\n    let wrong = ""\n${[...setup.map((x) => `    ${x}`), ...lines].join("\n")}\n    assert wrong == ""\n}\n`,
      );
    },
    write(helpers = []) {
      writeFileSync(
        sourceFile("blood/view", `${module}_tests.blood`),
        `namespace nf.view\n\n${[...helpers.map((helper) => `${helper}\n`), ...tests].join("\n")}`,
      );
    },
  };
}
