import { afterAll, afterEach, describe, expect, setDefaultTimeout, test } from "bun:test";
import { runInNewContext } from "node:vm";
import { registerDom, unregisterDom } from "./dom";

setDefaultTimeout(15_000);

const screen = registerDom("http://127.0.0.1:4646/");
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

const { act, createElement } = await import("react");
const { fireEvent, within } = await import("@testing-library/react");
const { render, warmUp } = await import("./render");
const { createBoardAppearance } = await import("../src/board-appearance");
const { appearanceScript } = await import("../src/lib/appearance-state");
const { AppearanceMenu } = await import("../src/components/nf/appearance-menu");

const html = document.documentElement;

const resetPage = () => {
  localStorage.clear();
  html.className = "";
  for (const name of ["data-color-scheme", "data-theme", "data-density", "data-palette"])
    html.removeAttribute(name);
};

afterEach(resetPage);

const runFirstPaintScript = () =>
  runInNewContext(appearanceScript(createBoardAppearance()), {
    document,
    localStorage,
    matchMedia: (query: string) => window.matchMedia(query),
  });
afterAll(unregisterDom);

const mountMenu = async () => {
  const appearance = createBoardAppearance();
  const disconnect = appearance.connect();
  const unmount = await render(createElement(AppearanceMenu, { appearance }));
  return async () => {
    await unmount();
    disconnect();
  };
};

const press = (element: HTMLElement) =>
  act(async () => {
    fireEvent.click(element);
  });

const choose = (group: string, name: string) =>
  press(within(screen.getByRole("radiogroup", { name: group })).getByRole("radio", { name }));

await warmUp(createElement(AppearanceMenu, { appearance: createBoardAppearance() }));

describe("appearance menu", () => {
  test("opens from the icon button with Colours, Density and Liquid", async () => {
    const unmount = await mountMenu();
    expect(screen.queryByRole("dialog")).toBeNull();
    await press(screen.getByRole("button", { name: "Appearance" }));
    for (const group of ["Colours", "Density", "Liquid"])
      expect(screen.getByRole("radiogroup", { name: group })).toBeTruthy();
    expect(screen.getByRole("radio", { name: "System" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Comfortable" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByRole("radio", { name: "Off" }).getAttribute("aria-checked")).toBe("true");
    await unmount();
  });

  test("each choice applies to the page at once and is kept in this browser", async () => {
    const unmount = await mountMenu();
    await press(screen.getByRole("button", { name: "Appearance" }));

    await choose("Colours", "Dark");
    expect(html.classList.contains("dark")).toBe(true);
    expect(html.getAttribute("data-color-scheme")).toBe("dark");
    expect(localStorage.getItem("nf-board.color-scheme")).toBe("dark");

    await choose("Density", "Compact");
    expect(html.getAttribute("data-density")).toBe("compact");
    expect(localStorage.getItem("nf-board.density")).toBe("compact");

    await choose("Liquid", "On");
    expect(html.getAttribute("data-theme")).toBe("liquid");
    expect(localStorage.getItem("nf-board.theme")).toBe("liquid");

    await choose("Colours", "Light");
    expect(html.classList.contains("dark")).toBe(false);
    expect(html.getAttribute("data-color-scheme")).toBe("light");
    await unmount();
  });
});

describe("appearance after a reload", () => {
  test("the first-paint script puts the kept choices on the page", () => {
    localStorage.setItem("nf-board.color-scheme", "dark");
    localStorage.setItem("nf-board.density", "compact");
    localStorage.setItem("nf-board.theme", "liquid");
    runFirstPaintScript();
    expect(html.classList.contains("dark")).toBe(true);
    expect(html.getAttribute("data-color-scheme")).toBe("dark");
    expect(html.getAttribute("data-density")).toBe("compact");
    expect(html.getAttribute("data-theme")).toBe("liquid");
  });

  test("with nothing kept, the first-paint script paints glass at the system's scheme", () => {
    runFirstPaintScript();
    expect(html.getAttribute("data-color-scheme")).toBe("system");
    expect(html.getAttribute("data-theme")).toBe("glass");
    expect(html.hasAttribute("data-density")).toBe(false);
  });

  test("a value the menu doesn't offer falls back to the default", () => {
    localStorage.setItem("nf-board.theme", "compact");
    localStorage.setItem("nf-board.density", "cosy");
    runFirstPaintScript();
    expect(html.getAttribute("data-theme")).toBe("glass");
    expect(html.hasAttribute("data-density")).toBe(false);
  });

  test("a new page reads the kept choices and the menu shows them", async () => {
    localStorage.setItem("nf-board.color-scheme", "light");
    localStorage.setItem("nf-board.density", "compact");
    localStorage.setItem("nf-board.theme", "liquid");
    const unmount = await mountMenu();
    expect(html.getAttribute("data-color-scheme")).toBe("light");
    expect(html.getAttribute("data-density")).toBe("compact");
    expect(html.getAttribute("data-theme")).toBe("liquid");
    await press(screen.getByRole("button", { name: "Appearance" }));
    expect(screen.getByRole("radio", { name: "Light" }).getAttribute("aria-checked")).toBe("true");
    expect(screen.getByRole("radio", { name: "Compact" }).getAttribute("aria-checked")).toBe(
      "true",
    );
    expect(screen.getByRole("radio", { name: "On" }).getAttribute("aria-checked")).toBe("true");
    await unmount();
  });
});
