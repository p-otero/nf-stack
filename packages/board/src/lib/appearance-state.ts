import { createColorScheme, createPreference, type ColorSchemeValue, type ValueStorage } from "@ui-sdk/core"
import { assumeType } from "@/lib/narrow"

const defaultThemes = ["default", "compact", "glass", "liquid"] as const
const defaultPalettes = ["default", "neutral", "blue", "violet", "green", "orange"] as const
const densities = ["default", "compact"] as const
const radii = ["default", "none", "sm", "md", "lg", "full"] as const

/** `data-density` on `<html>`: `"default"` leaves it off. */
type Density = (typeof densities)[number]
/** `data-radius` on `<html>`: `"default"` leaves it off, so the shape derives from `--radius`. */
type Radius = (typeof radii)[number]

type AppearanceOptions<Theme extends string, Palette extends string> = {
  /** `"system"` (default) follows the browser's `prefers-color-scheme`, live. */
  colorScheme?: ColorSchemeValue
  /** The `data-theme` on `<html>`; `"default"` leaves the attribute off. */
  theme?: NoInfer<Theme>
  themes?: readonly Theme[]
  /** The `data-palette` on `<html>` (from `@eskais/palettes`); `"default"` leaves it off, keeping your own seeds. */
  palette?: NoInfer<Palette>
  palettes?: readonly Palette[]
  /** The `data-density` on `<html>`: `"compact"` tightens sizes, spacing and type, apart from the radius. */
  density?: Density
  /** The `data-radius` on `<html>`: `"none"`, `"sm"`, `"md"`, `"lg"` or `"full"`, apart from the density. */
  radius?: Radius
  /** Where each choice is kept between visits, from `createLocalStorage` and friends. */
  storage?: {
    colorScheme?: ValueStorage
    theme?: ValueStorage
    palette?: ValueStorage
    density?: ValueStorage
    radius?: ValueStorage
  }
}

function setAttribute(html: HTMLElement, name: string, value: string) {
  if (value === "default") html.removeAttribute(name)
  else html.setAttribute(name, value)
}

const switchingAttribute = "data-appearance-switching"

/**
 * Runs `change`, which switches the look on `<html>` (a theme, palette, density, radius or colour scheme), with every
 * transition on the page off until the next frame, so the page restyles once instead of starting a transition on every
 * element. `createAppearance` does it for each change; call it around a switch of your own.
 */
function withoutTransitions(change: () => void) {
  if (typeof document === "undefined") {
    change()
    return
  }
  const html = document.documentElement
  html.setAttribute(switchingAttribute, "")
  requestAnimationFrame(() => {
    html.removeAttribute(switchingAttribute)
  })
  change()
  // Perf: the forced style recalculation computes the new look while transitions are off, so removing the attribute
  // in the next frame restyles without starting any.
  void getComputedStyle(html).transitionProperty
}

/**
 * Keeps the colour scheme, theme, palette, density and radius on `<html>`. `apply()` writes the current choice: call
 * it before the first render to avoid a flash. `connect()` applies now and on every change, the browser's scheme
 * included, until the function it returns runs.
 */
function createAppearance<
  Theme extends string = (typeof defaultThemes)[number],
  Palette extends string = (typeof defaultPalettes)[number],
>(options: AppearanceOptions<Theme, Palette> = {}) {
  // Workaround: without `themes` or `palettes`, the type parameters keep their defaults, the names of these lists; TypeScript
  // can't tie a generic's default to the argument being left out.
  const themes = options.themes ?? assumeType<readonly Theme[]>(defaultThemes)
  const palettes = options.palettes ?? assumeType<readonly Palette[]>(defaultPalettes)
  const colorScheme = createColorScheme({
    defaultValue: options.colorScheme ?? "system",
    global: true,
    storage: options.storage?.colorScheme,
  })
  const theme = createPreference<Theme>({
    values: themes,
    defaultValue: options.theme ?? themes[0]!,
    attribute: "data-theme",
    global: true,
    storage: options.storage?.theme,
  })
  const palette = createPreference<Palette>({
    values: palettes,
    defaultValue: options.palette ?? palettes[0]!,
    attribute: "data-palette",
    global: true,
    storage: options.storage?.palette,
  })

  const density = createPreference<Density>({
    values: densities,
    defaultValue: options.density ?? "default",
    attribute: "data-density",
    global: true,
    storage: options.storage?.density,
  })
  const radius = createPreference<Radius>({
    values: radii,
    defaultValue: options.radius ?? "default",
    attribute: "data-radius",
    global: true,
    storage: options.storage?.radius,
  })

  function apply() {
    if (typeof document === "undefined") return
    const html = document.documentElement
    const scheme = colorScheme.get()
    html.classList.toggle("dark", scheme.resolved === "dark")
    // Spec: the theme's no-JS dark fallback reads this, so an explicit light choice beats a dark system.
    html.setAttribute("data-color-scheme", scheme.value)
    setAttribute(html, "data-theme", theme.get().value)
    setAttribute(html, "data-palette", palette.get().value)
    setAttribute(html, "data-density", density.get().value)
    setAttribute(html, "data-radius", radius.get().value)
  }

  function look() {
    const scheme = colorScheme.get()
    return [scheme.resolved === "dark", scheme.value, theme, palette, density, radius]
      .map((part) => (typeof part === "object" ? part.get().value : String(part)))
      .join(" ")
  }

  function connect() {
    apply()
    let applied = look()
    // Perf: the colour scheme also notifies when only the system's scheme changes, which leaves an explicit light or
    // dark choice on screen as it was: restyling the page for it would be wasted.
    const switchLook = () => {
      const next = look()
      if (next === applied) return
      applied = next
      withoutTransitions(apply)
    }
    const stops = [colorScheme, theme, palette, density, radius].map((preference) => preference.subscribe(switchLook))
    return () => {
      for (const stop of stops) stop()
    }
  }

  return { colorScheme, theme, palette, density, radius, apply, connect }
}

type ScriptPreference = {
  attribute: string
  values: readonly string[]
  defaultValue: string
  storage?: { kind: string; id: string } | undefined
}

const savedChoiceReader =
  'function(k,i){try{if(k==="cookie"){var m=("; "+document.cookie).split("; "+encodeURIComponent(i)+"=");return m.length>1?decodeURIComponent(m[1].split(";")[0]):null}return(k==="local"?localStorage:sessionStorage).getItem(i)}catch(e){return null}}'

const applySaved =
  'function(r,p){var h=document.documentElement;for(var j=0;j<p.length;j++){try{var x=p[j],s=x[0]?r(x[0],x[1]):null;if(x[3].indexOf(s)<0)s=x[4];if(x[2]==="data-color-scheme"){h.setAttribute(x[2],s);h.classList.toggle("dark",s==="dark"||(s==="system"&&matchMedia("(prefers-color-scheme: dark)").matches))}else if(s==="default")h.removeAttribute(x[2]);else h.setAttribute(x[2],s)}catch(e){}}}'

function scriptLiteral(value: unknown) {
  return JSON.stringify(value).replaceAll("<", "\\u003c")
}

/**
 * An inline script that writes what `apply()` writes, from the saved choices, before the first paint: render it in
 * `<head>` (or let `<Appearance>` render it) on a server-rendered or prerendered page, so a saved density, radius,
 * theme, palette or colour scheme doesn't change the page after it shows. A cookie storage is read too.
 */
function appearanceScript(
  appearance: Record<"colorScheme" | "theme" | "palette" | "density" | "radius", ScriptPreference>,
) {
  const preferences: ScriptPreference[] = [
    appearance.colorScheme,
    appearance.theme,
    appearance.palette,
    appearance.density,
    appearance.radius,
  ]
  const list = preferences.map((preference) => [
    preference.storage?.kind ?? null,
    preference.storage?.id ?? null,
    preference.attribute,
    preference.values,
    preference.defaultValue,
  ])
  return `(${applySaved})(${savedChoiceReader},${scriptLiteral(list)})`
}

type Appearance<Theme extends string = string, Palette extends string = string> = ReturnType<
  typeof createAppearance<Theme, Palette>
>

export { appearanceScript, createAppearance, defaultPalettes, defaultThemes, densities, radii, withoutTransitions }
export type { Appearance, AppearanceOptions, Density, Radius }
