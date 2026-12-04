import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

const gitHistoryClass = (wide: boolean): string =>
  cn("min-h-0 flex-1", wide ? "w-2/5 min-w-136 shrink-0" : "max-h-160");

const gitPaneClass = (wide: boolean): string => (wide ? "min-h-0 flex-1" : "h-160");

function GitTabFrame({
  wide,
  busy = false,
  header,
  history,
  pane,
}: {
  wide: boolean;
  busy?: boolean;
  header?: ReactNode;
  history: ReactNode;
  pane: ReactNode;
}) {
  return (
    <div
      data-slot="nf-git-tab"
      aria-busy={busy ? "true" : undefined}
      className="flex min-w-0 flex-col gap-group"
    >
      {header}
      <div
        data-slot="git-tab-columns"
        className={cn("flex min-h-0 min-w-0 gap-group", wide ? "h-200" : "flex-col")}
      >
        {history}
        {wide ? pane : null}
      </div>
      {wide ? null : pane}
    </div>
  );
}

export { GitTabFrame, gitHistoryClass, gitPaneClass };
