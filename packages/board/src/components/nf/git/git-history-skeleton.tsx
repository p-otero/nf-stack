import type { ReactNode } from "react";

import { WorktreePickerSkeleton } from "@/components/nf/git/git-worktree-picker-skeleton";
import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const HISTORY_WIDTHS = [
  "w-11/12",
  "w-5/6",
  "w-10/12",
  "w-3/4",
  "w-4/5",
  "w-2/3",
  "w-3/5",
  "w-7/12",
  "w-9/12",
  "w-1/2",
  "w-5/12",
  "w-2/5",
  "w-1/3",
] as const;

function GitScopeSkeleton() {
  return (
    <>
      <Skeleton className="h-control-sm w-32" />
      <WorktreePickerSkeleton />
      <Skeleton className="h-control-sm w-20" />
    </>
  );
}

function GitHistorySkeleton({
  className,
  headerStart,
  label = "Reading the history…",
}: {
  className?: string;
  headerStart?: ReactNode;
  label?: string;
}) {
  return (
    <div
      data-slot="git-history-skeleton"
      aria-busy="true"
      className={cn(
        "flex min-h-0 min-w-0 flex-col gap-items rounded-surface border bg-card px-inset-item py-inset-item text-card-foreground shadow-surface",
        className,
      )}
    >
      <p className="sr-only">{label}</p>
      <div
        data-slot="git-history-header-skeleton"
        className="flex min-w-0 items-center justify-between gap-items px-(--item-padding-x)"
      >
        <span className="flex min-w-0 items-center gap-inline">
          {headerStart ?? <GitScopeSkeleton />}
        </span>
        <Skeleton className="h-4 w-16 shrink-0" />
      </div>
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
        {HISTORY_WIDTHS.map((width) => (
          <div key={width} className="flex h-7.5 shrink-0 items-center">
            <Skeleton className={cn("h-4", width)} />
          </div>
        ))}
      </div>
    </div>
  );
}

export { GitHistorySkeleton };
