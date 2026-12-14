"use client"

import { Preferences } from "@ui-sdk/react/preferences"
import { useSyncExternalStore, type ReactNode } from "react"

import { useConnectedAppearance } from "@/components/ui/use-appearance"
import {
  appearanceScript,
  createAppearance,
  densities,
  radii,
  withoutTransitions,
  type Appearance as AppearanceState,
  type Density,
  type Radius,
} from "@/lib/appearance-state"

type AppearanceProps<Theme extends string, Palette extends string> = {
  appearance: AppearanceState<Theme, Palette>
  /**
   * Renders `appearanceScript` in the server's HTML, so the saved choices are on `<html>` before the first paint.
   * `false` when the page's `<head>` already runs it.
   */
  script?: boolean
  /** The nonce your Content Security Policy gives inline scripts. */
  nonce?: string
  children?: ReactNode
}

const noSubscribe = () => () => {}

/**
 * Keeps `.dark`, `data-color-scheme`, `data-theme`, `data-palette`, `data-density` and `data-radius` on `<html>` in sync
 * with `appearance` while it's mounted.
 */
function Appearance<Theme extends string, Palette extends string>({
  appearance,
  script = true,
  nonce,
  children,
}: AppearanceProps<Theme, Palette>) {
  useConnectedAppearance(appearance)
  const fromServer = useSyncExternalStore(
    noSubscribe,
    () => false,
    () => true,
  )
  return (
    <>
      {script && fromServer ? (
        <script
          data-slot="appearance-script"
          nonce={nonce}
          suppressHydrationWarning
          dangerouslySetInnerHTML={{ __html: appearanceScript(appearance) }}
        />
      ) : null}
      <Preferences preferences={[appearance.colorScheme]}>{children}</Preferences>
    </>
  )
}

export { Appearance, appearanceScript, createAppearance, densities, radii, withoutTransitions }
export type { AppearanceProps, AppearanceState, Density, Radius }
