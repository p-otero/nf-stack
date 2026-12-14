import * as Effect from "effect/Effect";
import { pullRequestHref } from "@nf/core";
import type { Project } from "@nf/core";
import { UsageError } from "./args.ts";

/** The URL a `--pr` value records: a full one, or a number of the project's GitHub repository. */
export const pullRequestUrl = (
  value: string,
  project: Project,
): Effect.Effect<string, UsageError> => {
  const href = pullRequestHref(value, project.remote_url);
  return href === null
    ? Effect.fail(
        new UsageError({
          message: "--pr needs a pull request URL, or a number and a GitHub origin remote",
        }),
      )
    : Effect.succeed(href);
};
