/** The same numbers on every run. */
export const seeded = (seed) => {
  let state = seed >>> 0;
  return (below) => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return Math.floor((state / 2 ** 32) * below);
  };
};

const day = 86_400_000;
const start = Date.parse("2026-05-04T09:00:00Z");

/** A history in `git log --topo-order`: `lines` branches at once at most, with merges of up to `most` parents. */
export const history = (seed, size, { lines = 4, most = 3, linear = 3, missing = false } = {}) => {
  const next = seeded(seed);
  const commits = [];
  const open = ["c0"];
  let made = 1;
  const fresh = () => `c${made++}`;
  while (open.length > 0 && commits.length < size) {
    const id = open.shift();
    const parents = [];
    const kind = next(linear + 3);
    if (kind === 0 && open.length > 0) {
      parents.push(open[next(open.length)]);
    } else if (kind === 1) {
      parents.push(fresh());
      const more = 1 + next(most - 1);
      for (let i = 0; i < more; i += 1) if (open.length + parents.length < lines + 1) parents.push(next(4) === 0 && open.length > 0 ? open[next(open.length)] : fresh());
    } else if (kind === 2 && next(3) === 0) {
      if (missing) parents.push("gone");
    } else parents.push(fresh());
    const own = [...new Set(parents)];
    commits.push({ id, parents: own, message: `Change ${id}`, date: new Date(start - commits.length * day * 0.7).toISOString() });
    for (const parent of own.filter((x) => x !== "gone" && !open.includes(x)).toReversed()) {
      if (next(3) === 0) open.push(parent);
      else open.unshift(parent);
    }
    if (open.length === 0 && commits.length < size && next(2) === 0) open.push(fresh());
  }
  return commits;
};

export const chain = (size) =>
  Array.from({ length: size }, (_, i) => ({ id: `c${i}`, parents: i + 1 < size ? [`c${i + 1}`] : [], message: `Change ${i}`, date: new Date(start - i * day).toISOString() }));

/** The commit as `HistoryCommit` reads it. */
export const forBlood = ({ id, parents, message, date, author, body, tags, stats, status, unpushed }) => ({
  id,
  parents,
  message,
  date,
  author: author ?? null,
  body: body ?? null,
  tags: (tags ?? []).map((tag) => tag.label),
  stats: stats ?? null,
  pending: status === "pending",
  unpushed: unpushed === true,
});
