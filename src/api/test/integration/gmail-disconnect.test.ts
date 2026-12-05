import { env, SELF } from "cloudflare:test";
import { verifyToken } from "@clerk/backend";
import { recordGmailAddonLink } from "@nylon-impossible/shared/gmail-link";
import { generateKeyPair, type JWTVerifyGetKey, SignJWT } from "jose";
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  type vi,
} from "vitest";
import { __setGoogleJwksForTest } from "../../src/lib/addon-auth";
import { eq, getDb, gmailAddonLinks, todos, users } from "../../src/lib/db";
import { mockGetUserList } from "../__mocks__/clerk-backend";
import {
  callWorker as call,
  cleanDb,
  SESSION,
  seedTodo,
  seedUser,
} from "../helpers";

// Disconnect Gmail (#924): `GET /users/me` lists the connected Google
// addresses, `DELETE /users/me/gmail` removes them and stops the panel linking
// one again by email until the user connects from its "Connect Nylon" card.

const mockVerifyToken = verifyToken as ReturnType<typeof vi.fn>;

const ME = "user_test_123";
const OTHER = "user_other_456";
const GOOGLE_SUB = "google-sub-abc";
const AUDIENCE = "https://api.nylonimpossible.com/gmail-addon";

let privateKey: CryptoKey;
let publicKey: CryptoKey;

const db = () => getDb(env.DB);

async function link(googleSub: string, clerkUserId: string, email: string) {
  await db().insert(gmailAddonLinks).values({ googleSub, clerkUserId, email });
}

async function linksOf(clerkUserId: string) {
  return db()
    .select({ googleSub: gmailAddonLinks.googleSub })
    .from(gmailAddonLinks)
    .where(eq(gmailAddonLinks.clerkUserId, clerkUserId));
}

async function disconnectedAt(userId = ME) {
  const [row] = await db()
    .select({ at: users.gmailDisconnectedAt })
    .from(users)
    .where(eq(users.id, userId));
  return row.at;
}

async function getMe() {
  const res = await call("/users/me", { token: SESSION });
  expect(res.status).toBe(200);
  return res.json<{ gmailAccounts: string[] }>();
}

const disconnect = () =>
  call("/users/me/gmail", { method: "DELETE", token: SESSION });

/** A Google ID token for the panel, signed by the local test key. */
async function idToken() {
  return new SignJWT({ email: "test@example.com", email_verified: true })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer("https://accounts.google.com")
    .setAudience(AUDIENCE)
    .setSubject(GOOGLE_SUB)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

/** The panel's homepage card title: "Connect Nylon", or none when linked. */
async function homepageTitle(): Promise<string | undefined> {
  const res = await SELF.fetch("http://localhost/gmail-addon/homepage", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Authorization: `Bearer ${await idToken()}`,
    },
    body: "{}",
  });
  expect(res.status).toBe(200);
  // biome-ignore lint/suspicious/noExplicitAny: Google's card JSON
  const body = await res.json<any>();
  return body.action.navigations[0].pushCard.header?.title;
}

/** Clerk finds this Nylon account signed in with the same Google account. */
function clerkHasGoogleSignIn() {
  mockGetUserList.mockResolvedValue({
    data: [
      {
        id: ME,
        externalAccounts: [
          {
            provider: "oauth_google",
            providerUserId: GOOGLE_SUB,
            emailAddress: "test@example.com",
          },
        ],
      },
    ],
    totalCount: 1,
  });
}

describe("Disconnect Gmail", () => {
  beforeAll(async () => {
    ({ privateKey, publicKey } = await generateKeyPair("RS256", {
      extractable: true,
    }));
    const resolver: JWTVerifyGetKey = async () => publicKey;
    __setGoogleJwksForTest(resolver);
  });

  afterAll(() => {
    __setGoogleJwksForTest(undefined);
  });

  beforeEach(async () => {
    await cleanDb();
    mockVerifyToken.mockReset();
    mockVerifyToken.mockResolvedValue({ sub: ME });
    mockGetUserList.mockReset();
    mockGetUserList.mockResolvedValue({ data: [], totalCount: 0 });
    await seedUser(ME, "test@example.com");
    await seedUser(OTHER, "other@example.com");
  });

  describe("GET /users/me", () => {
    it("has no Gmail accounts when none is connected", async () => {
      expect((await getMe()).gmailAccounts).toEqual([]);
    });

    it("lists the caller's connected Google addresses, and no one else's", async () => {
      await link("sub-1", ME, "sam@gmail.com");
      await link("sub-2", ME, "sam.work@gmail.com");
      await link("sub-3", OTHER, "other@gmail.com");
      expect((await getMe()).gmailAccounts.sort()).toEqual([
        "sam.work@gmail.com",
        "sam@gmail.com",
      ]);
    });

    it("PATCH answers with them too", async () => {
      await link("sub-1", ME, "sam@gmail.com");
      const res = await call("/users/me", {
        method: "PATCH",
        token: SESSION,
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ theme: "dark" }),
      });
      expect(res.status).toBe(200);
      expect(
        (await res.json<{ gmailAccounts: string[] }>()).gmailAccounts,
      ).toEqual(["sam@gmail.com"]);
    });
  });

  describe("DELETE /users/me/gmail", () => {
    it("removes every link of the caller's and no one else's, and keeps todos", async () => {
      await link("sub-1", ME, "sam@gmail.com");
      await link("sub-2", ME, "sam.work@gmail.com");
      await link("sub-3", OTHER, "other@gmail.com");
      await seedTodo("11111111-1111-4111-8111-111111111111", ME, {
        title: "Reply to Alex",
      });

      const res = await disconnect();
      expect(res.status).toBe(204);
      expect(await linksOf(ME)).toEqual([]);
      expect(await linksOf(OTHER)).toEqual([{ googleSub: "sub-3" }]);
      expect(await disconnectedAt()).toBeInstanceOf(Date);
      expect(await disconnectedAt(OTHER)).toBeNull();
      expect(
        await db()
          .select({ id: todos.id })
          .from(todos)
          .where(eq(todos.userId, ME)),
      ).toHaveLength(1);
      expect((await getMe()).gmailAccounts).toEqual([]);
    });

    it("is idempotent", async () => {
      expect((await disconnect()).status).toBe(204);
      expect((await disconnect()).status).toBe(204);
      expect(await linksOf(ME)).toEqual([]);
    });

    it("needs a signed-in user", async () => {
      const res = await call("/users/me/gmail", { method: "DELETE" });
      expect(res.status).toBe(401);
    });
  });

  describe("the panel afterwards", () => {
    it("before disconnecting, the panel links by email on its own", async () => {
      clerkHasGoogleSignIn();
      expect(await homepageTitle()).toBeUndefined();
      expect(await linksOf(ME)).toEqual([{ googleSub: GOOGLE_SUB }]);
    });

    it("shows the Connect card even though the verified email matches the Google sign-in", async () => {
      clerkHasGoogleSignIn();
      await link(GOOGLE_SUB, ME, "test@example.com");
      expect(await homepageTitle()).toBeUndefined();

      expect((await disconnect()).status).toBe(204);
      expect(await homepageTitle()).toBe("Connect Nylon");
      expect(await linksOf(ME)).toEqual([]);
    });

    it("connecting from the panel links it again and turns the fast path back on", async () => {
      clerkHasGoogleSignIn();
      await link(GOOGLE_SUB, ME, "test@example.com");
      await disconnect();
      expect(await homepageTitle()).toBe("Connect Nylon");

      // What the web's connectGmailAddon records once the signed state checks out.
      await recordGmailAddonLink(db(), {
        googleSub: GOOGLE_SUB,
        clerkUserId: ME,
        email: "test@example.com",
      });
      expect(await disconnectedAt()).toBeNull();
      expect(await homepageTitle()).toBeUndefined();

      // The fast path works again: with the link gone, the panel relinks by email.
      await db().delete(gmailAddonLinks);
      expect(await homepageTitle()).toBeUndefined();
      expect(await linksOf(ME)).toEqual([{ googleSub: GOOGLE_SUB }]);
    });
  });
});
