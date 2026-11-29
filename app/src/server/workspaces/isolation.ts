import { expect } from "bun:test";
import { eq } from "drizzle-orm";
import type { Database } from "../db";
import { workspaceMember } from "../db/schema";
import { WORKSPACE_NOT_FOUND } from "./routes";

/** What the helper needs from the app under test: its request function (with the peer address already set). */
export interface IsolationApp {
  request(path: string, init?: RequestInit): Response | Promise<Response>;
  database: Database;
  baseUrl: string;
  /** Token of the setup page, to create the administrator on an empty database. */
  setupToken: string;
}

export interface IsolationUser {
  userId: string;
  /** Session cookie, ready for a `cookie` header. */
  cookie: string;
  /** The user's Default workspace. */
  workspaceId: string;
}

export interface IsolationFixture {
  admin: IsolationUser;
  a: IsolationUser;
  b: IsolationUser;
  app: IsolationApp;
  /** Request as one of the users (`undefined`: no session). */
  as(who: IsolationUser | undefined, path: string, init?: RequestInit): Promise<Response>;
}

const PASSWORD = "correct horse battery";
const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(";")[0])
    .join("; ");

/**
 * Two ordinary users A and B (each with a Default workspace) and an administrator, all signed in.
 * The app must be created with `access: { allowSignup: true }` on an empty database.
 */
export async function createIsolationFixture(app: IsolationApp): Promise<IsolationFixture> {
  const json = (path: string, body: unknown) =>
    Promise.resolve(
      app.request(path, {
        method: "POST",
        headers: { "content-type": "application/json", origin: app.baseUrl },
        body: JSON.stringify(body),
      }),
    );
  const signIn = async (email: string, name: string, register: boolean): Promise<IsolationUser> => {
    if (register) expect((await json("/api/auth/sign-up/email", { name, email, password: PASSWORD })).status).toBe(200);
    const res = await json("/api/auth/sign-in/email", { email, password: PASSWORD });
    expect(res.status).toBe(200);
    const { user } = (await res.json()) as { user: { id: string } };
    const [member] = await app.database.db
      .select({ workspaceId: workspaceMember.workspaceId })
      .from(workspaceMember)
      .where(eq(workspaceMember.userId, user.id));
    return { userId: user.id, cookie: cookieOf(res), workspaceId: member.workspaceId };
  };

  expect(
    (await json("/api/setup", { token: app.setupToken, name: "Admin", email: "admin@isolation.test", password: PASSWORD })).status,
  ).toBe(200);
  const admin = await signIn("admin@isolation.test", "Admin", false);
  const a = await signIn("a@isolation.test", "A", true);
  const b = await signIn("b@isolation.test", "B", true);
  const as: IsolationFixture["as"] = async (who, path, init = {}) =>
    app.request(path, {
      ...init,
      headers: { origin: app.baseUrl, ...(init.headers as Record<string, string>), ...(who ? { cookie: who.cookie } : {}) },
    });
  return { admin, a, b, app, as };
}

/**
 * Checks one route under `/api/workspaces/<id>/...`: A reaches their own workspace; B and the administrator get
 * the same 404 as for an id that does not exist (never 403) on A's workspace; no session gives 401.
 * `path` builds the URL from a workspace id; `init` is the request (method, body).
 */
export async function expectWorkspaceIsolated(
  f: IsolationFixture,
  path: (workspaceId: string) => string,
  init: RequestInit = {},
) {
  const missing = await f.as(f.a, path("doesNotExist"), init);
  expect(missing.status).toBe(404);
  const missingBody = await missing.text();
  expect(JSON.parse(missingBody)).toEqual(WORKSPACE_NOT_FOUND);

  for (const intruder of [f.b, f.admin]) {
    const res = await f.as(intruder, path(f.a.workspaceId), init);
    expect(res.status).toBe(404);
    expect(await res.text()).toBe(missingBody);
  }
  expect((await f.as(undefined, path(f.a.workspaceId), init)).status).toBe(401);
  // Not a blanket 404: the owner gets through.
  expect((await f.as(f.a, path(f.a.workspaceId), init)).status).not.toBe(404);
}
