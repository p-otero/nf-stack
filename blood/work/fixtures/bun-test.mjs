import { isDeepStrictEqual, inspect } from "node:util";

const root = { name: "", before: [], after: [], beforeAll: [], afterAll: [], tests: [], parent: null };
let scope = root;

export const describe = (name, body) => {
  scope = { name, before: [], after: [], beforeAll: [], afterAll: [], tests: [], parent: scope };
  scope.parent.tests.push(scope);
  body();
  scope = scope.parent;
};
export const test = (name, body) => scope.tests.push({ name, body });
export const it = test;
export const beforeEach = (body) => scope.before.push(body);
export const afterEach = (body) => scope.after.push(body);
export const beforeAll = (body) => scope.beforeAll.push(body);
export const afterAll = (body) => scope.afterAll.push(body);
export const setDefaultTimeout = () => {};

const asymmetric = Symbol("asymmetric");
const matcher = (matches) => ({ [asymmetric]: matches });
const subset = (value, wanted) => {
  if (wanted?.[asymmetric] !== undefined) return wanted[asymmetric](value);
  if (Array.isArray(wanted)) return Array.isArray(value) && value.length === wanted.length && wanted.every((w, i) => subset(value[i], w));
  if (wanted === null || typeof wanted !== "object") return Object.is(value, wanted);
  if (value === null || typeof value !== "object") return false;
  return Object.entries(wanted).every(([key, w]) => subset(value[key], w));
};
const plain = (value) => {
  if (Array.isArray(value)) return value.map(plain);
  if (value === null || typeof value !== "object" || value[asymmetric] !== undefined || ![Object.prototype, null].includes(Object.getPrototypeOf(value))) return value;
  return Object.fromEntries(Object.entries(value).filter(([, v]) => v !== undefined).map(([k, v]) => [k, plain(v)]));
};
const equal = (value, wanted) => {
  if (wanted?.[asymmetric] !== undefined) return wanted[asymmetric](value);
  if (Array.isArray(wanted)) return Array.isArray(value) && value.length === wanted.length && wanted.every((w, i) => equal(value[i], w));
  if (wanted !== null && typeof wanted === "object" && [Object.prototype, null].includes(Object.getPrototypeOf(wanted))) {
    const [a, b] = [plain(value), plain(wanted)];
    if (a === null || typeof a !== "object") return false;
    return Object.keys(a).length === Object.keys(b).length && Object.keys(b).every((key) => equal(a[key], b[key]));
  }
  return isDeepStrictEqual(value, wanted);
};
const has = (value, wanted) => (typeof value === "string" ? value.includes(wanted) : [...value].includes(wanted));

const checks = {
  toBe: (v, w) => Object.is(v, w),
  toBeCloseTo: (v, w, digits = 2) => Math.abs(v - w) < 10 ** -digits / 2,
  toBeDefined: (v) => v !== undefined,
  toBeGreaterThan: (v, w) => v > w,
  toBeInstanceOf: (v, w) => v instanceof w,
  toBeLessThan: (v, w) => v < w,
  toBeLessThanOrEqual: (v, w) => v <= w,
  toBeNaN: (v) => Number.isNaN(v),
  toBeNull: (v) => v === null,
  toBeUndefined: (v) => v === undefined,
  toContain: has,
  toContainEqual: (v, w) => [...v].some((item) => equal(item, w)),
  toEqual: equal,
  toHaveLength: (v, w) => v.length === w,
  toHaveProperty: (v, w) => w in v,
  toMatch: (v, w) => (typeof w === "string" ? v.includes(w) : w.test(v)),
  toMatchObject: subset,
  toStartWith: (v, w) => v.startsWith(w),
};

export const expect = (value) => {
  const against = (wantsMatch) =>
    Object.fromEntries(
      Object.entries(checks).map(([name, check]) => [
        name,
        (...wanted) => {
          if (check(value, ...wanted) !== wantsMatch)
            throw new Error(`expected ${inspect(value, { depth: 6 }).slice(0, 1500)} ${wantsMatch ? "" : "not "}${name} ${inspect(wanted, { depth: 6 }).slice(0, 1500)}`);
        },
      ]),
    );
  return { ...against(true), not: against(false) };
};
expect.any = (type) => matcher((v) => v instanceof type || typeof v === type.name.toLowerCase());
expect.objectContaining = (wanted) => matcher((v) => subset(v, wanted));
expect.stringContaining = (wanted) => matcher((v) => typeof v === "string" && v.includes(wanted));
expect.stringMatching = (wanted) => matcher((v) => typeof v === "string" && (typeof wanted === "string" ? v.includes(wanted) : wanted.test(v)));

/** Runs, in order, the tests whose name matches `only` and whose turn it is among `of` runners; `started` hears each name. */
export const runAll = async (started, { runner, of, only }) => {
  const failures = [];
  let [count, turn] = [0, 0];
  const run = async (group, name, before, after, above = []) => {
    const groups = [...above, group];
    const [ups, downs] = [[...before, ...group.before], [...group.after, ...after]];
    for (const entry of group.tests) {
      const full = [name, entry.name].filter((part) => part !== "").join(" > ");
      if (entry.tests !== undefined) {
        await run(entry, full, ups, downs, groups);
        continue;
      }
      if (!only.test(full) || turn++ % of !== runner) continue;
      count += 1;
      started(full);
      try {
        for (const up of groups.flatMap((one) => one.beforeAll.splice(0))) await up();
        for (const up of ups) await up();
        await entry.body();
      } catch (error) {
        failures.push(`${full}: ${error?.stack ?? error}`);
      }
      for (const down of downs) await down();
    }
    for (const down of group.afterAll) await down();
  };
  await run(root, "", [], []);
  return { count, failures };
};
