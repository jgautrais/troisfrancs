/** An open session as the server lists it: never its token. */
export interface OpenSession {
  id: string;
  current: boolean;
  /** Names without a version, null when not recognised. */
  browser: string | null;
  os: string | null;
  ipAddress: string | null;
  /** ISO instants, in UTC. */
  createdAt: string;
  lastActivityAt: string;
}
