import * as Effect from "effect/Effect";
import type { TaskNoticeView, TaskView } from "@nf/contracts";
import { TaskStore } from "../persistence/task-store.persistence.ts";

/** The newest notice of every task, by task key: what became of the message that wakes its thread. */
export const latestNoticeViews = Effect.fn("Board.latestNoticeViews")(function* (
  projectId: string,
) {
  const store = yield* TaskStore;
  const notices = yield* store.listLatestNotices(projectId);
  const views = notices.map((notice): [string, TaskNoticeView] => [
    notice.task_key,
    {
      id: notice.id,
      state: notice.state,
      delivery: notice.delivery,
      reason: notice.reason,
    },
  ]);
  return new Map(views);
});

/** The task's view with its latest notice, and the same view when the task has none. */
export const withNotice = (view: TaskView, notice: TaskNoticeView | undefined): TaskView =>
  notice === undefined ? view : { ...view, notice };
