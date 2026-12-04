import { Skeleton } from "@/components/ui/skeleton";
import { cn } from "@/lib/utils";

const TREE_WIDTHS = ["w-3/4", "w-2/3", "w-3/5", "w-1/2", "w-7/12", "w-5/12", "w-2/5"] as const;

const DIFF_WIDTHS = [
  "w-5/6",
  "w-11/12",
  "w-3/4",
  "w-2/3",
  "w-1/2",
  "w-3/5",
  "w-4/5",
  "w-7/12",
  "w-9/12",
  "w-5/12",
  "w-10/12",
  "w-1/3",
  "w-2/5",
  "w-1/4",
] as const;

function GitPaneSkeleton({
  className,
  label = "Reading the changes…",
}: {
  className?: string;
  label?: string;
}) {
  return (
    <div
      data-slot="git-pane-skeleton"
      aria-busy="true"
      className={cn("flex min-h-0 min-w-0 flex-col gap-items", className)}
    >
      <p className="sr-only">{label}</p>
      <div
        data-slot="git-pane-header-skeleton"
        className="flex flex-col gap-inline rounded-surface border bg-card px-inset-item py-inset-item"
      >
        <div className="flex h-control-sm items-center">
          <Skeleton className="h-5 w-2/5" />
        </div>
        <div className="flex h-control-sm items-center">
          <Skeleton className="h-4 w-3/5" />
        </div>
      </div>
      <div data-slot="git-diff-skeleton" className="flex min-h-0 flex-1 flex-col gap-items">
        <div
          data-slot="git-diff-toolbar-skeleton"
          className="flex flex-wrap items-center gap-items"
        >
          <Skeleton className="size-control shrink-0" />
          <Skeleton className="h-4 w-24 shrink-0" />
          <span className="ms-auto flex items-center gap-items">
            <Skeleton className="h-control w-44 shrink-0" />
            <Skeleton className="h-control w-30 shrink-0" />
          </span>
        </div>
        <div className="flex min-h-0 flex-1 gap-group">
          <div
            data-slot="git-file-tree-skeleton"
            className="flex w-52 shrink-0 flex-col gap-inline narrow:hidden"
          >
            {TREE_WIDTHS.map((width) => (
              <Skeleton key={width} className={cn("h-5 shrink-0", width)} />
            ))}
          </div>
          <div
            data-slot="git-diff-text-skeleton"
            className="flex min-h-0 min-w-0 flex-1 flex-col gap-inline overflow-hidden rounded-surface border bg-background px-inset-item py-inset-item"
          >
            <div className="flex min-w-0 items-center gap-items">
              <Skeleton className="size-4 shrink-0" />
              <Skeleton className="h-control-sm w-20 shrink-0" />
              <Skeleton className="h-4 w-40 shrink-0" />
              <Skeleton className="ms-auto h-4 w-16 shrink-0" />
            </div>
            <Skeleton className="h-4 w-1/2 shrink-0" />
            {DIFF_WIDTHS.map((width) => (
              <Skeleton key={width} className={cn("h-4 shrink-0", width)} />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

export { GitPaneSkeleton };
