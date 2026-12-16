import { usePreference } from "@ui-sdk/react/preferences";
import { MonitorIcon, MoonIcon, SunIcon } from "lucide-react";
import { useId, type ReactNode } from "react";

import type { BoardAppearance } from "@/board-appearance";
import { Popover, PopoverContent, PopoverTitle, PopoverTrigger } from "@/components/ui/popover";
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from "@/components/ui/segmented-control";

const SCHEMES = [
  { value: "system", label: "System", icon: <MonitorIcon aria-hidden /> },
  { value: "light", label: "Light", icon: <SunIcon aria-hidden /> },
  { value: "dark", label: "Dark", icon: <MoonIcon aria-hidden /> },
] as const;

const DENSITIES = [
  { value: "default", label: "Comfortable" },
  { value: "compact", label: "Compact" },
] as const;

const THEMES = [
  { value: "glass", label: "Off" },
  { value: "liquid", label: "On" },
] as const;

type Choice<Value extends string> = { value: Value; label: string; icon?: ReactNode };

function ChoiceRow<Value extends string>({
  label,
  choices,
  value,
  onChange,
}: {
  label: string;
  choices: readonly Choice<Value>[];
  value: string;
  onChange: (value: Value) => void;
}) {
  const labelId = useId();
  return (
    <div className="flex flex-col gap-inline">
      <span id={labelId} className="text-sm font-medium">
        {label}
      </span>
      <SegmentedControl
        aria-labelledby={labelId}
        value={value}
        onValueChange={(next) => {
          const choice = choices.find((item) => item.value === next);
          if (choice !== undefined) onChange(choice.value);
        }}
        className="w-full"
      >
        <SegmentedControlIndicator />
        {choices.map((choice) => (
          <SegmentedControlItem key={choice.value} value={choice.value} className="flex-1">
            {choice.icon}
            {choice.label}
          </SegmentedControlItem>
        ))}
      </SegmentedControl>
    </div>
  );
}

/** Colours, density and Liquid for this browser; each choice applies at once and is kept. */
function AppearanceMenu({
  appearance,
  defaultOpen = false,
}: {
  appearance: BoardAppearance;
  defaultOpen?: boolean;
}) {
  const scheme = usePreference(appearance.colorScheme).value;
  const density = usePreference(appearance.density).value;
  const theme = usePreference(appearance.theme).value;
  const current = SCHEMES.find((item) => item.value === scheme) ?? SCHEMES[0];
  return (
    <Popover defaultOpen={defaultOpen}>
      <PopoverTrigger variant="ghost" size="icon" aria-label="Appearance">
        {current.icon}
      </PopoverTrigger>
      <PopoverContent align="end" className="w-80">
        <PopoverTitle>Appearance</PopoverTitle>
        <ChoiceRow
          label="Colours"
          choices={SCHEMES}
          value={scheme}
          onChange={(next) => appearance.colorScheme.set(next)}
        />
        <ChoiceRow
          label="Density"
          choices={DENSITIES}
          value={density}
          onChange={(next) => appearance.density.set(next)}
        />
        <ChoiceRow
          label="Liquid"
          choices={THEMES}
          value={theme}
          onChange={(next) => appearance.theme.set(next)}
        />
      </PopoverContent>
    </Popover>
  );
}

export { AppearanceMenu };
