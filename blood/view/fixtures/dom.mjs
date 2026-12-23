import { GlobalRegistrator } from "@happy-dom/global-registrator";

GlobalRegistrator.register({ width: 1400, height: 900 });
globalThis.IS_REACT_ACT_ENVIRONMENT = true;

let width = 500;
/** Every letter is as wide as this, so that a test can say how wide a text is. */
const LETTER = 6.5;
const rect = (w, h) => ({ x: 0, y: 0, left: 0, top: 0, right: w, bottom: h, width: w, height: h, toJSON() {} });
const heights = { "h-80": 320, "h-64": 256 };
Element.prototype.getBoundingClientRect = function () {
  if (this.id === "recharts_measurement_span") return rect(this.textContent.length * LETTER, 16);
  const figure = this.closest("figure");
  if (!figure) return rect(0, 0);
  const named = Object.entries(heights).find(([name]) => figure.classList.contains(name));
  return rect(width, named ? named[1] : Number.parseFloat(figure.style.height));
};
globalThis.ResizeObserver = class {
  constructor(notify) {
    this.notify = notify;
  }
  observe(target) {
    this.notify([{ target, contentRect: target.getBoundingClientRect() }], this);
  }
  unobserve() {}
  disconnect() {}
};

/** What a component draws in a box of this width. */
globalThis.draw = async (element, at) => {
  const { act } = await import("react");
  const { createRoot } = await import("react-dom/client");
  width = at;
  const host = document.createElement("div");
  document.body.append(host);
  const root = createRoot(host);
  await act(async () => root.render(element));
  return host;
};
