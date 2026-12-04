import { GitHistorySkeleton } from "@/components/nf/git/git-history-skeleton";
import { GitPaneSkeleton } from "@/components/nf/git/git-pane-skeleton";
import { GitTabFrame, gitHistoryClass, gitPaneClass } from "@/components/nf/git/git-tab-frame";
import { Skeleton } from "@/components/ui/skeleton";

function GitTabSkeleton({ wide }: { wide: boolean }) {
  return (
    <GitTabFrame
      wide={wide}
      busy
      header={
        <>
          <p className="sr-only">Reading the repositories…</p>
          <div className="flex items-center px-inset-item">
            <Skeleton className="h-4 w-64" />
          </div>
        </>
      }
      history={<GitHistorySkeleton className={gitHistoryClass(wide)} />}
      pane={wide ? <GitPaneSkeleton className={gitPaneClass(wide)} /> : null}
    />
  );
}

export { GitTabSkeleton };
