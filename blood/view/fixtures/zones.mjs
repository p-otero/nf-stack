const H = 3_600_000;

/** The changes of offset of a zone between two years, as the page's host has to give them. */
export const zone = (name, from = 2024, to = 2028) => {
  const format = new Intl.DateTimeFormat("en", { timeZone: name, timeZoneName: "short" });
  const offset = new Intl.DateTimeFormat("en", { timeZone: name, timeZoneName: "longOffset" });
  const part = (f, t) => f.formatToParts(t).find((x) => x.type === "timeZoneName").value;
  const minutes = (t) => {
    const [, sign, h, m] = /GMT(?:([+-])(\d+):(\d+))?/.exec(part(offset, t));
    return sign ? (sign === "-" ? -1 : 1) * (Number(h) * 60 + Number(m)) : 0;
  };
  const spans = [];
  for (let t = Date.UTC(from, 0, 1); t < Date.UTC(to, 0, 1); t += H / 2) {
    const last = spans.at(-1);
    const offset_minutes = minutes(t);
    if (last?.offset_minutes === offset_minutes) continue;
    const label = part(format, t);
    spans.push({ from_ms: t, offset_minutes, label: label.startsWith("GMT") ? null : label });
  }
  return { name: format.resolvedOptions().timeZone, spans };
};
