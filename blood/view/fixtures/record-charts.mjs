import nice from "recharts/lib/util/scale/getNiceTickValues.js";
import { createElement } from "react";
import { suite, variant, wire } from "./blood-test.mjs";
import { setup, views } from "./telemetry-sample.mjs";
import { CacheChart } from "@/components/nf/cache-chart";
import { CostFirstPassChart } from "@/components/nf/cost-first-pass-chart";
import { CostToAcceptanceChart } from "@/components/nf/cost-to-acceptance-chart";
import { DailyCostChart } from "@/components/nf/daily-cost-chart";

const { test, write } = suite("charts");
const { getNiceTickValues } = nice;
const noop = () => {};
const text = (node) => node?.textContent ?? "";
const float = (x) => (/[.e]/.test(String(x)) ? String(x) : `${x}.0`);
const LETTER = 6.5;
const number = (node, name) => Math.round(Number(node.getAttribute(name)) * 100) / 100;
const ticks = (svg, axis, along) =>
  [...svg.querySelectorAll(`.recharts-${axis}Axis-tick-labels text`)].map((node) => [[...node.querySelectorAll("tspan")].map(text).join("|"), number(node, along)]);
const lines = (svg, side, name) => [...svg.querySelectorAll(`.recharts-cartesian-grid-${side} line`)].map((node) => number(node, name));
const radius = (node) => {
  const arc = /A\s*([\d.]+)/.exec(node.getAttribute("d"));
  return arc ? Math.round(Number(arc[1]) * 100) / 100 : 0;
};
const bars = (svg) =>
  [...svg.querySelectorAll(".recharts-bar")].flatMap((group, series) =>
    [...group.querySelectorAll("path.recharts-rectangle")].map((node) => [series, ...["x", "y", "width", "height"].map((name) => number(node, name)), radius(node)]),
  );
const drawn = async (component, props, width) => (await globalThis.draw(createElement(component, props), width)).querySelector("svg.recharts-surface");
const groups = { groupBy: "strategy", entity: "strategy", onGroupBy: noop };
const js = (value) => wire(value);

const charts = [];
for (const [name, view] of Object.entries(views)) {
  for (const width of [560, 333.5]) {
    const costs = await drawn(CostToAcceptanceChart, { view, ...groups }, width);
    if (costs) charts.push([`drawn_lying(cost_chart(${name}, ${float(width)}).chart, [row.label.clone() for row in cost_chart(${name}, ${float(width)}).rows], 120.0)`,
      js([number(costs, "height"), lines(costs, "vertical", "x1"), ticks(costs, "x", "x"), ticks(costs, "y", "y"), bars(costs)])]);
    for (const by of ["contexts", "models"]) {
      const cache = await drawn(CacheChart, { view, cacheBy: by, onCacheBy: noop }, width);
      const call = `cache_chart(${name}, ${variant(by)}, ${float(width)})`;
      if (cache) charts.push([`drawn_lying(${call}.chart, [row.label.clone() for row in ${call}.rows], 132.0)`,
        js([number(cache, "height"), lines(cache, "vertical", "x1"), ticks(cache, "x", "x"), ticks(cache, "y", "y"), bars(cache)])]);
    }
    const days = await drawn(DailyCostChart, { view }, width);
    if (days) charts.push([`drawn_standing(daily_chart(${name}, ${float(width)}, madrid))`,
      js([lines(days, "horizontal", "y1"), ticks(days, "x", "x"), ticks(days, "y", "y"), bars(days)])]);
    const scatter = await drawn(CostFirstPassChart, { view, ...groups, logoOf: () => "logo.svg" }, width);
    if (scatter) charts.push([`drawn_scatter(scatter_chart(${name}, ${float(width)}))`,
      js([lines(scatter, "vertical", "x1"), lines(scatter, "horizontal", "y1"), ticks(scatter, "x", "x"), ticks(scatter, "y", "y"),
        [...scatter.querySelectorAll("circle")].map((node) => [...["cx", "cy", "r"].map((key) => number(node, key)), number(node.nextSibling, "width")])])]);
  }
}
test("the four charts draw what recharts draws", charts, setup.filter((line) => !line.startsWith("let empty")));

const tops = [1e-9, 0.00037, 0.0004, 0.01, 0.0299, 0.03, 0.07, 0.3, 0.39999, 0.4, 0.41, 0.7, 1, 1.1, 2.3, 3.99, 4, 4.01, 7.31, 9.02, 10, 11, 12, 39, 39.9, 40, 41, 77, 99, 100, 123.45, 399, 400, 401, 999, 1234.5678, 98765.4321, 1e6, 0.1 + 0.2, 1 / 3, 1e15 / 7];
test("round values of an axis", tops.map((x) => [`json(nice_ticks(${float(x)}))`, js(getNiceTickValues([0, x], 5, true, "adaptive"))]));

write([
  `/// Every letter is as wide as in the recording.
priv fn letters(text: str) -> f64 { nf.domain.utf16_len(text).to_f64() * ${LETTER} }`,
  `priv fn placed(texts: Vec<str>, centres: Vec<f64>, sizes: Vec<f64>, to: f64) -> str {
    items([items([json(texts[label.index]), near(label.at)]) for label in visible_labels(centres, sizes, 0.0, to)])
}`,
  `priv fn tick_labels(ticks: Vec<Tick>, to: f64, tall: bool) -> str {
    let texts = [tick.text.clone() for tick in ticks]
    let sizes = [if tall { 16.0 } else { letters(text) } for text in texts]
    placed(texts, [tick.at for tick in ticks], sizes, to)
}`,
  `priv fn drawn_bars(chart: BarChart) -> str {
    let out: Vec<str> = []
    for series in 0u64..2 {
        for bar in chart.bars {
            let r = bar.rect
            if bar.series == series { out.push(items([json(series), near(r.x), near(r.y), near(r.width), near(r.height), near(bar.radius)])) }
        }
    }
    items(out)
}`,
  `priv fn grid(ticks: Vec<Tick>) -> str { items([near(tick.at) for tick in ticks]) }`,
  `priv fn drawn_lying(chart: BarChart, labels: Vec<str>, room: f64) -> str {
    let rows: Vec<str> = []
    for i in 0..labels.len() {
        let lines = wrapped_label(labels[i], [letters(word) for word in label_words(labels[i])], letters(" "), room)
        rows.push(items([json(std.text.join(lines, "|")), near(chart.centres[i])]))
    }
    items([near(chart.height), grid(chart.ticks), tick_labels(chart.ticks, chart.width, false), items(rows), drawn_bars(chart)])
}`,
  `priv fn drawn_standing(days: DailyChart) -> str {
    let texts = [row.label.clone() for row in days.rows]
    let chart = days.chart
    let labels = placed(texts, chart.centres, [letters(text) for text in texts], chart.width)
    items([grid(chart.ticks), labels, tick_labels(chart.ticks, chart.height, true), drawn_bars(chart)])
}`,
  `priv fn drawn_scatter(chart: ScatterChart) -> str {
    let points = [items([near(p.x), near(p.y), near(p.radius), near(p.logo)]) for p in chart.points]
    let costs = tick_labels(chart.cost_ticks, chart.width, false)
    let rates = tick_labels(chart.rate_ticks, chart.height, true)
    items([grid(chart.cost_ticks), grid(chart.rate_ticks), costs, rates, items(points)])
}`,
]);
process.exit(0);
