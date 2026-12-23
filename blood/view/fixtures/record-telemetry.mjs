import { createElement } from "react";
import { list, lit, opt, read, suite, variant, wire } from "./blood-test.mjs";
import { setup, views as samples } from "./telemetry-sample.mjs";
import { zone } from "./zones.mjs";
import { ShareBar } from "@/components/nf/share-bar";
import { sampleSizeLevel } from "@/components/nf/telemetry-config";
import * as format from "@/components/nf/telemetry-format";
import { TelemetryTab } from "@/components/nf/telemetry-tab";
import { paginate, selectionState, sortRows, toggleIds } from "@/lib/data-table-model";

const { test, write } = suite("telemetry");
const { full, empty } = samples;
const js = wire;
const float = (x) => (/[.e]/.test(String(x)) ? String(x) : `${Object.is(x, -0) ? "-0" : x}.0`);
const text = (node) => node?.textContent ?? "";
const spaces = (s) => s.replaceAll(/\s+/g, " ").trim();

const amounts = [0, 0.000001, 0.00999, 0.01, 0.012345, 0.99999, 1, 1.005, 12.5, 1234.567, -0.5, -2];
test("costs, axis numbers and days", [
  ...amounts.map((x) => [`format_cost(${float(x)})`, format.formatCurrency(x)]),
  ...[0, 0.25, 0.123456, 1234.5, 99999, 1e6].map((x) => [`format_axis(${float(x)})`, format.formatAxis(x)]),
  ...["2026-12-23", "2026-01-01", "2024-02-29", "soon"].map((x) => [`format_day(${lit(x)}, madrid)`, format.formatDay(x)]),
  ...["2026-12-31T23:30:00Z", "2026-07-01T21:59:59Z"].map((x) => [`format_date(${lit(x)}, madrid)`, format.formatDate(x)]),
  ...[[0, 0], [0, 3], [1, 3], [2, 3], [7, 7]].map(([accepted, total]) => [
    `first_pass_text(nf.contracts.TelemetryFirstPass { accepted: ${accepted}, total: ${total} })`,
    format.rateText({ accepted, total }),
  ]),
  ...["short", "exactly-twenty-two-char", "exactly-twenty-two-cha", "ñandú-😀-😀-😀-😀-muy-largo", "😀".repeat(12)].map((x) => [
    `items([json(short_label(${lit(x)})), json(short_label(${lit(x)}, 26))])`,
    wire([format.shortLabel(x), format.shortLabel(x, 26)]).replaceAll(/\\ud[89ab]../g, "\ufffd"),
  ]),
  ...[0, 1, 9, 10, 29, 30].map((n) => [`json(sample_level(${n}))`, wire(sampleSizeLevel(n))]),
], [`let madrid = ${read("Zone", zone("Europe/Madrid"))}`]);

for (const [name, view] of Object.entries({ full, empty })) {
  const views = { strategy: name === "empty" ? { ...view, rows: full.rows.slice(0, 1) } : view };
  const tab = await globalThis.draw(createElement(TelemetryTab, { telemetry: views, sync: { lastRunAt: null, running: false, error: null, skipped: null } }), 560);
  const slot = (root, slotName) => [...root.querySelectorAll(`[data-slot="${slotName}"]`)];
  const visible = (node) => {
    const copy = node.cloneNode(true);
    for (const hidden of copy.querySelectorAll(".sr-only")) hidden.remove();
    return spaces(copy.textContent);
  };
  const stats = slot(tab, "stat").map((node) => ({ label: text(slot(node, "stat-label")[0]), value: visible(slot(node, "stat-value")[0]), hint: text(slot(node, "stat-hint")[0]) }));
  test(`the figures at the top, ${name}`, [[`json(telemetry_stats(${name}))`, js(stats)]], setup.filter((x) => x.startsWith(`let ${name}`)));
  const saved = [...tab.querySelectorAll("*")].filter((node) => node.children.length === 0 && /^saved |without both rates/.test(text(node))).map(text);
  test(`what the cache saved, ${name}`, [[`savings_text(${name})`, js([saved[0], saved[1] ?? null])]], setup.filter((x) => x.startsWith(`let ${name}`)));
  if (name === "empty") continue;
  const description = [...tab.querySelectorAll("p")].map(text).find((x) => x.startsWith("Base and repairs"));
  test("what the cost chart covers", [[`cost_description(full, "strategy", madrid)`, description]], [setup[0], setup.at(-1)]);
  const list = [...tab.querySelectorAll("li.grid")].map((li) => {
    const [head, bar, foot] = li.children;
    const badge = foot.querySelector("[title]");
    return [text(head.children[0]), text(head.children[1]), ...[...bar.children].map((x) => Math.round(Number.parseFloat(x.style.width) * 100) / 100 || 0), text(foot.children[0]), text(foot.children[1].children[0]), badge?.title ?? null];
  });
  test("cost by kind of context", [[`contexts_text(full)`, js(list)]], [setup[0]]);
  const names = ["entity", "tasks", "firstPass", "cost", "repairs", "tokens", "cache", "spawns", "share"];
  const table = tab.querySelector('table[aria-label="Telemetry per entity"]') ?? [...tab.querySelectorAll("table")].at(-1);
  const cells = () => [...table.querySelectorAll("tbody tr")].map((tr) => [...tr.children].map((td) => visible(td)));
  test("the table as it opens", [[`table_text(telemetry_table(full))`, js(cells())]], [setup[0]]);
  test("the table's columns", [[`json([column.title() for column in all_columns()])`, js([...table.querySelectorAll("thead th")].map(visible))]]);
  const value = {
    entity: (r) => r.entity.label, tasks: (r) => r.tasks, firstPass: (r) => format.rate(r.firstPass), cost: (r) => r.costToAcceptance.value, repairs: (r) => r.repairs,
    tokens: (r) => r.tokens.value, cache: (r) => r.cacheShare, spawns: (r) => r.spawns, share: (r) => r.share.cost,
  };
  test("the table by every column", names.flatMap((columnId) => ["ascending", "descending"].map((direction) => [
    `json([row.key.clone() for row in telemetry_table(full, ${variant(columnId[0].toUpperCase() + columnId.slice(1))}, ${variant(direction)})])`,
    js(sortRows(full.rows, { columnId, direction }, value[columnId]).map((r) => r.entity.id)),
  ])), [setup[0]]);
}

const shares = [null, 0, 0.0004, 0.0099, 0.00999, 0.01, 0.015, 0.125, 0.5, 0.996, 1, 1.4, -1];
const share = [];
for (const value of shares) {
  const node = (await globalThis.draw(createElement(ShareBar, { value, label: "cost share" }), 10)).firstChild;
  share.push([`json(share_text(${opt(value, float)}, "cost share"))`, js({ text: text(node), title: node.title, width: Number.parseFloat(node.querySelector("span > span > span").style.width) })]);
}
test("parts of a total", share);

const labels = ["T-10", "T-9", "t-9", "T-09", "Éclair", "eclair", "Eclair 2", "éclair 10", "a", "B", "", " ", "10", "9", "1.10", "1.9", "a10b2", "a10b10", "a-b", "ab", "a b", "Straße", "strasse", "ñandú", "nandu", "zeta", "10a", "10", "00010", "99999999999999999999", "100000000000000000000", "_x", "x_", "Ångström", "angstrom", "sol/x", "sol.x", "日本"];
const { compare } = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const sign = (n) => (n < 0 ? "<" : n > 0 ? ">" : "=");
test("names in the order of the table", labels.map((a) => [`compared(${lit(a)}, ${list(labels)})`, labels.map((b) => sign(compare(a, b))).join("")]));
test("pages, selection", [
  ...[[0, 1, 10], [5, 1, 10], [25, 1, 10], [25, 3, 10], [25, 9, 10], [25, 0, 10], [25, -4, 10], [30, 3, 10], [25, 2, 0]].map(([total, page, size]) => {
    const found = paginate(Array.from({ length: total }, (_, i) => i), page, size);
    const from = found.rows[0] ?? 0;
    return [`json(table_page(${total}, ${page}, ${size}))`, js({ from, to: from + found.rows.length, page: found.page, page_count: found.pageCount })];
  }),
  ...[[[], []], [["a"], []], [["a", "b"], ["b"]], [["a", "b"], ["b", "a", "c"]]].map(([ids, selected]) => [
    `json(selection_state(${list(ids)}, chosen(${list(selected)})))`, js(selectionState(ids, new Set(selected))),
  ]),
  ...[[[], ["a", "b"], true], [["a", "c"], ["b", "a"], true], [["a", "b", "c"], ["b", "x"], false], [["a"], ["a"], false]].map(([selected, ids, on]) => [
    `json(toggle_ids(${list(selected)}, ${list(ids)}, ${on}))`, js(toggleIds(selected, ids, on)),
  ]),
]);

write([
  `priv fn chosen(ids: Vec<str>) -> Set<str> {
    let out: Set<str> = Set.new()
    for id in ids { out.insert(id.clone()) }
    out
}`,
  `priv fn compared(a: str, others: Vec<str>) -> str {
    let out = ""
    for b in others {
        out.push(match compare_labels(a, b) {
            .Less => "<",
            .Equal => "=",
            .Greater => ">",
        })
    }
    out
}`,
  `priv fn all_columns() -> Vec<TelemetryColumn> { [.Entity, .Tasks, .FirstPass, .Cost, .Repairs, .Tokens, .Cache, .Spawns, .Share] }`,
  `priv fn savings_text(view: nf.contracts.TelemetryView) -> str {
    let (saved, unpriced) = cache_savings(view)
    items([json(saved), json(unpriced)])
}`,
  `priv fn contexts_text(view: nf.contracts.TelemetryView) -> str {
    let out: Vec<str> = []
    for c in context_costs(view) {
        let hint: Option<str> = if c.sample is .Some(badge) { .Some(badge.hint.clone()) } else { .None }
        out.push(items([json(c.mode), json(c.counts), near(c.base_width), near(c.repair_width), json(c.cost), json(c.first_pass), json(hint)]))
    }
    items(out)
}`,
  `priv fn table_text(rows: Vec<TelemetryTableRow>) -> str {
    let out: Vec<str> = []
    for row in rows {
        let kind = if row.kind == .Coordination { "coordination" } else { "" }
        let sample = if row.sample is .Some(badge) { badge.text.clone() } else { "" }
        let cells = [
            "\${row.label}$kind",
            row.tasks.clone(),
            "\${row.first_pass}$sample",
            row.cost.text.clone(),
            row.repairs.clone(),
            row.tokens.text.clone(),
            row.cache.clone(),
            row.spawns.clone(),
            row.share.text.clone(),
        ]
        out.push(items([json(cell) for cell in cells]))
    }
    items(out)
}`,
]);
process.exit(0);
