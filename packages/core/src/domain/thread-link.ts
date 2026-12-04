const THREAD_LINK = /^t3-thread:\/\/v2\/([^/?#]+)\/([^/?#]+)\/?$/i;
const THREAD_SCHEME = /^t3-thread:/i;

/** The environment and thread a T3 thread link names. */
export interface ThreadLink {
  readonly environment: string;
  readonly thread: string;
}

function decode(segment: string): string | null {
  try {
    return decodeURIComponent(segment);
  } catch {
    return null;
  }
}

/** What a `t3-thread://v2/<environment>/<thread>` link names, or null for any other form. */
export function parseThreadLink(link: string): ThreadLink | null {
  const match = THREAD_LINK.exec(link.trim());
  if (match === null) return null;
  const environment = decode(match[1] ?? "");
  const thread = decode(match[2] ?? "");
  return environment === null || thread === null ? null : { environment, thread };
}

/** Whether the URL uses the scheme T3 returns for a thread; no desktop app registers it. */
export function hasThreadLinkScheme(link: string): boolean {
  return THREAD_SCHEME.test(link.trim());
}
