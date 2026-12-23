import { flag } from "./access";

/** Every release address is built from this constant and a validated version number, never from a response. */
export const REPOSITORY_URL = "https://github.com/jgautrais/troisfrancs";
export const RELEASES_URL = `${REPOSITORY_URL}/releases`;
const LATEST_URL = "https://api.github.com/repos/jgautrais/troisfrancs/releases/latest";
/** Nothing about the instance: the client name GitHub requires is the default one of the runtime. */
const REQUEST_HEADERS = { accept: "application/vnd.github+json" };

const CACHE_MS = 6 * 60 * 60 * 1000;
const RETRY_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 5000;

export interface Release {
  /** Without the leading "v". */
  version: string;
  url: string;
}

const releaseUrl = (version: string) => `${RELEASES_URL}/tag/v${version}`;

/** An installed version that names a release, pre-releases included ("dev" and the like do not). */
function parseVersion(version: string) {
  const match = /^(\d+)\.(\d+)\.(\d+)(-[0-9A-Za-z.-]+)?$/.exec(version);
  if (!match) return null;
  return { numbers: [Number(match[1]), Number(match[2]), Number(match[3])], pre: match[4] !== undefined };
}

export const isReleaseVersion = (version: string) => parseVersion(version) !== null;

/** Negative: `installed` is older than `latest`; positive: newer. A pre-release is older than its final release. */
function compare(installed: string, latest: string): number {
  const a = parseVersion(installed)!;
  const b = parseVersion(latest)!;
  for (let i = 0; i < 3; i++) if (a.numbers[i] !== b.numbers[i]) return a.numbers[i]! - b.numbers[i]!;
  return Number(b.pre) - Number(a.pre);
}

/**
 * The release page of the installed version, null when it is not a release. An installed version ahead of the
 * latest known release may not have its page yet: the list of releases then.
 */
export function installedReleaseUrl(installed: string, latest: string | null): string | null {
  if (!isReleaseVersion(installed)) return null;
  return latest !== null && compare(installed, latest) > 0 ? RELEASES_URL : releaseUrl(installed);
}

/** The latest release when it is strictly newer than the installed version. */
export function newerRelease(installed: string, latest: string | null): Release | null {
  if (latest === null || !isReleaseVersion(installed) || compare(installed, latest) >= 0) return null;
  return { version: latest, url: releaseUrl(latest) };
}

/** `UPDATE_CHECK`: ask GitHub which release is the latest. Default: true. */
export const parseUpdateCheck = (env: Record<string, string | undefined>) => flag(env.UPDATE_CHECK, true);

export interface LatestRelease {
  /** The latest release known now, never waiting; starts a refresh in the background when the value is stale. */
  latest(): string | null;
}

export interface LatestReleaseOptions {
  fetch?: (url: string, init: RequestInit) => Promise<Response>;
  /** Milliseconds since the epoch. */
  now?: () => number;
  log?: (line: string) => void;
  timeoutMs?: number;
}

export function createLatestRelease(options: LatestReleaseOptions = {}) {
  const request = options.fetch ?? fetch;
  const now = options.now ?? Date.now;
  const log = options.log ?? console.warn;
  let known: string | null = null;
  let nextCheck = 0;
  let pending: Promise<void> | null = null;

  async function refresh() {
    try {
      const res = await request(LATEST_URL, { headers: REQUEST_HEADERS, signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS) });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const body = (await res.json()) as { tag_name?: unknown; draft?: unknown; prerelease?: unknown } | null;
      const match = typeof body?.tag_name === "string" ? /^v(\d+\.\d+\.\d+)$/.exec(body.tag_name) : null;
      if (!match || body?.draft === true || body?.prerelease === true) throw new Error("no usable release in the response");
      known = match[1]!;
      nextCheck = now() + CACHE_MS;
    } catch (error) {
      nextCheck = now() + RETRY_MS;
      log(`Update check failed: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  return {
    latest() {
      if (!pending && now() >= nextCheck) pending = refresh().finally(() => (pending = null));
      return known;
    },
    /** Resolves when no refresh is running (tests). */
    settled: () => pending ?? Promise.resolve(),
  };
}

/** The checker of a running server, with a first check at once; undefined when nothing must ever be asked. */
export function startUpdateCheck(env: Record<string, string | undefined>, version: string, options?: LatestReleaseOptions) {
  if (!parseUpdateCheck(env) || !isReleaseVersion(version)) return undefined;
  const checker = createLatestRelease(options);
  checker.latest();
  return checker;
}
