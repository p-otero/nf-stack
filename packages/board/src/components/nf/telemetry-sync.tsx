import { useCallback, useState } from "react";
import { RefreshCwIcon } from "lucide-react";

import type { SyncView } from "@nf/contracts";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { RelativeTime, useNow } from "@/components/ui/relative-time";
import { Spinner } from "@/components/ui/spinner";

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Why the last pass failed: the one this page ran, else the one the server's schedule recorded. */
const failureOf = (local: string | null, sync: SyncView): string | null => local ?? sync.error;

function SyncProgress({ sync, pending }: { sync: SyncView; pending: boolean }) {
  const now = useNow();
  if (pending || sync.running) {
    return (
      <span className="inline-flex items-center gap-inline">
        <Spinner size="sm" label="Syncing telemetry" />
        Syncing…
      </span>
    );
  }
  if (sync.skipped !== null) {
    return <span>{sync.skipped}</span>;
  }
  if (sync.lastRunAt === null) return <span>Not synced yet</span>;
  return (
    <span>
      Last synced <RelativeTime value={sync.lastRunAt} now={now} className="text-foreground" />
    </span>
  );
}

/**
 * The Telemetry tab's sync bar: when it last synced and a Refresh that runs one through the
 * server, with the failure shown in place of a silent no-op.
 */
function TelemetrySync({
  sync,
  onRefresh,
}: {
  sync: SyncView;
  /** Absent on a snapshot, which has no server to sync with. */
  onRefresh?: (() => Promise<void>) | undefined;
}) {
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<string | null>(null);
  const busy = pending || sync.running;
  const error = failureOf(failure, sync);

  const refresh = useCallback(() => {
    if (onRefresh === undefined) return;
    setPending(true);
    setFailure(null);
    void onRefresh()
      .catch((cause: unknown) => setFailure(messageOf(cause)))
      .finally(() => setPending(false));
  }, [onRefresh]);

  return (
    <div data-slot="nf-telemetry-sync" className="flex flex-col gap-group">
      <div className="flex flex-wrap items-center justify-between gap-inline text-sm text-muted-foreground">
        <SyncProgress sync={sync} pending={pending} />
        {onRefresh === undefined ? null : (
          <Button
            size="sm"
            variant="outline"
            loading={busy}
            aria-label="Refresh telemetry"
            onClick={refresh}
          >
            <RefreshCwIcon aria-hidden="true" />
            Refresh
          </Button>
        )}
      </div>
      {error === null ? null : (
        <Alert data-slot="nf-telemetry-sync-error" tone="destructive" live className="text-sm">
          <AlertTitle>The telemetry sync failed</AlertTitle>
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}
    </div>
  );
}

export { TelemetrySync };
