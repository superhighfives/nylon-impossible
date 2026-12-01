import { env } from "cloudflare:test";
import {
  DEMO_SEED_EMAILS,
  DEMO_SEED_TODOS,
} from "@nylon-impossible/shared/demo-seed";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  and,
  eq,
  getDb,
  lists,
  todos,
  todoUrls,
  users,
} from "../../src/lib/db";
import { ensureUser } from "../../src/lib/ensure-user";
import type { Env } from "../../src/types";
import { mockGetUser } from "../__mocks__/clerk-backend";
import { cleanDb } from "../helpers";

const USER = "user_demo_1";
const DEV_ENV = { ...env, ENVIRONMENT: "development" } as Env["Bindings"];

function signInAs(email: string) {
  mockGetUser.mockResolvedValue({ emailAddresses: [{ emailAddress: email }] });
}

async function systemKinds(userId: string) {
  const rows = await getDb(env.DB)
    .select({ systemKind: lists.systemKind })
    .from(lists)
    .where(eq(lists.userId, userId));
  return rows.map((r) => r.systemKind).sort();
}

const ALL_KINDS = ["someday", "thisWeek", "today"];

/**
 * A D1 binding that runs `beforeListsInsert` before any `insert into lists`
 * sent as its own statement (not in a batch). That's the gap between the two
 * inserts a provision used to make.
 */
function withHookBeforeListsInsert(
  db: D1Database,
  beforeListsInsert: () => Promise<unknown>,
): D1Database {
  const hook = (stmt: D1PreparedStatement): D1PreparedStatement =>
    new Proxy(stmt, {
      get(target, prop) {
        if (prop === "bind") {
          return (...args: unknown[]) => hook(target.bind(...args));
        }
        if (prop === "run" || prop === "all" || prop === "raw") {
          return async (...args: unknown[]) => {
            await beforeListsInsert();
            // biome-ignore lint/suspicious/noExplicitAny: forwarding a D1 method
            return (target as any)[prop](...args);
          };
        }
        const value = Reflect.get(target, prop);
        return typeof value === "function" ? value.bind(target) : value;
      },
    });
  return new Proxy(db, {
    get(target, prop) {
      if (prop === "prepare") {
        return (query: string) => {
          const stmt = target.prepare(query);
          return /^insert into "lists"/i.test(query.trim()) ? hook(stmt) : stmt;
        };
      }
      const value = Reflect.get(target, prop);
      return typeof value === "function" ? value.bind(target) : value;
    },
  });
}

describe("ensureUser", () => {
  beforeEach(cleanDb);
  afterEach(() => signInAs("test@example.com"));

  it("seeds every demo todo and link for a demo email", async () => {
    const [email] = DEMO_SEED_EMAILS;
    signInAs(email);
    const db = getDb(env.DB);

    expect(await ensureUser(DEV_ENV, db, USER)).toBe("ok");

    const seededTodos = await db
      .select({ id: todos.id })
      .from(todos)
      .where(eq(todos.userId, USER));
    expect(seededTodos).toHaveLength(DEMO_SEED_TODOS.length);
    const links = DEMO_SEED_TODOS.flatMap((t) => t.urls ?? []);
    expect(await db.select({ id: todoUrls.id }).from(todoUrls)).toHaveLength(
      links.length,
    );
  });

  it("seeds only the system lists for anyone else", async () => {
    signInAs("someone@example.com");
    const db = getDb(env.DB);

    expect(await ensureUser(DEV_ENV, db, USER)).toBe("ok");

    expect(
      await db.select().from(lists).where(eq(lists.userId, USER)),
    ).toHaveLength(3);
    expect(await db.select().from(todos)).toHaveLength(0);
  });

  it("writes no user row when its system lists can't be written", async () => {
    signInAs("someone@example.com");
    const db = getDb(env.DB);
    await env.DB.prepare(
      "CREATE TRIGGER fail_lists_insert BEFORE INSERT ON lists BEGIN SELECT RAISE(ABORT, 'lists insert failed'); END",
    ).run();
    try {
      await expect(ensureUser(DEV_ENV, db, USER)).rejects.toThrow();
    } finally {
      await env.DB.prepare("DROP TRIGGER fail_lists_insert").run();
    }

    expect(await db.select().from(users).where(eq(users.id, USER))).toEqual(
      [],
    );
  });

  it("gives a request that arrives mid-provision its system lists", async () => {
    signInAs("someone@example.com");
    const db = getDb(env.DB);
    let second: Promise<{ result: string; kinds: string[] }> | undefined;
    const runSecond = async () => {
      const result = await ensureUser(DEV_ENV, db, USER);
      return { result, kinds: (await systemKinds(USER)) as string[] };
    };
    // If the first provision writes its lists as a separate statement, the
    // second request runs in that gap.
    const hooked = getDb(
      withHookBeforeListsInsert(env.DB, () => {
        second ??= runSecond();
        return second;
      }),
    );

    expect(await ensureUser(DEV_ENV, hooked, USER)).toBe("ok");
    const { result, kinds } = await (second ?? runSecond());

    expect(result).toBe("ok");
    expect(kinds).toEqual(ALL_KINDS);
  });

  it("leaves one set of system lists after two concurrent first requests", async () => {
    signInAs("someone@example.com");
    const db = getDb(env.DB);

    expect(
      await Promise.all([
        ensureUser(DEV_ENV, db, USER),
        ensureUser(DEV_ENV, db, USER),
      ]),
    ).toEqual(["ok", "ok"]);

    expect(await systemKinds(USER)).toEqual(ALL_KINDS);
  });

  it("gives an existing account without lists its lists, and no demo todos", async () => {
    const [email] = DEMO_SEED_EMAILS;
    signInAs(email);
    const db = getDb(env.DB);
    await db.insert(users).values({ id: USER, email });
    mockGetUser.mockClear();

    expect(await ensureUser(DEV_ENV, db, USER)).toBe("ok");

    expect(await systemKinds(USER)).toEqual(ALL_KINDS);
    expect(await db.select().from(todos)).toHaveLength(0);
    expect(mockGetUser).not.toHaveBeenCalled();
  });

  it("fills in only the system lists an account is missing", async () => {
    signInAs("someone@example.com");
    const db = getDb(env.DB);
    await ensureUser(DEV_ENV, db, USER);
    const [today] = await db
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.userId, USER), eq(lists.systemKind, "today")));
    await db
      .delete(lists)
      .where(and(eq(lists.userId, USER), eq(lists.systemKind, "someday")));

    expect(await ensureUser(DEV_ENV, db, USER)).toBe("ok");

    expect(await systemKinds(USER)).toEqual(ALL_KINDS);
    const [todayAfter] = await db
      .select({ id: lists.id })
      .from(lists)
      .where(and(eq(lists.userId, USER), eq(lists.systemKind, "today")));
    expect(todayAfter.id).toBe(today.id);
  });

  it("writes no lists when the email belongs to another account", async () => {
    signInAs("taken@example.com");
    const db = getDb(env.DB);
    await db.insert(users).values({ id: "user_other", email: "taken@example.com" });

    expect(await ensureUser(DEV_ENV, db, USER)).toBe("email_conflict");

    expect(await systemKinds(USER)).toEqual([]);
  });
});
