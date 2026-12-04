import { env, SELF } from "cloudflare:test";
import { dueLabel, type Recurrence } from "@nylon-impossible/shared";
import { and, eq } from "drizzle-orm";
import { generateKeyPair, type JWTVerifyGetKey, SignJWT } from "jose";
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { __setGoogleJwksForTest } from "../../src/lib/addon-auth";
import {
  getDb,
  gmailAddonLinks,
  lists,
  todos,
  todoUrls,
} from "../../src/lib/db";
import { mockGetUserList } from "../__mocks__/clerk-backend";
import {
  fetchUrlMetadataResult,
  mockFetchUrlMetadata,
  resetUrlMetadataMock,
} from "../__mocks__/url-metadata";
import {
  cleanDb,
  getTodayListId,
  getTombstone,
  seedTodo,
  seedUser,
} from "../helpers";

async function getTimeListId(
  kind: "thisWeek" | "someday",
  userId = "user_test_123",
) {
  const db = getDb(env.DB);
  const [list] = await db
    .select({ id: lists.id })
    .from(lists)
    .where(
      and(
        eq(lists.userId, userId),
        eq(lists.kind, "system"),
        eq(lists.systemKind, kind),
      ),
    );
  if (!list) throw new Error(`No ${kind} list seeded for user ${userId}`);
  return list.id;
}

const getSomedayListId = (userId?: string) => getTimeListId("someday", userId);

/** Midnight UTC `days` from now: the canonical stored form of a due day. */
function dueIn(days: number): Date {
  const d = new Date();
  d.setUTCHours(0, 0, 0, 0);
  d.setUTCDate(d.getUTCDate() + days);
  return d;
}

/** A section by its header, or by name alone ("Today" finds "Today · 3"). */
const section = (card: any, header: string) =>
  card.sections.find(
    (s: any) => s.header === header || s.header?.startsWith(`${header} · `),
  );

const rowTitles = (s: any) =>
  s.widgets
    .filter((w: any) => w.decoratedText?.switchControl)
    .map((w: any) => w.decoratedText.text);

const AUDIENCE = "https://api.nylonimpossible.com/gmail-addon";
const ISSUER = "https://accounts.google.com";
const GOOGLE_SUB = "google-sub-abc";

let privateKey: CryptoKey;
let publicKey: CryptoKey;

async function idToken(
  claims: Record<string, unknown> = {},
  opts: { audience?: string } = {},
): Promise<string> {
  return new SignJWT({
    email: "test@example.com",
    email_verified: true,
    ...claims,
  })
    .setProtectedHeader({ alg: "RS256" })
    .setIssuer(ISSUER)
    .setAudience(opts.audience ?? AUDIENCE)
    .setSubject((claims.sub as string) ?? GOOGLE_SUB)
    .setIssuedAt()
    .setExpirationTime("5m")
    .sign(privateKey);
}

async function post(
  path: string,
  token: string | null,
  body: unknown = {},
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/json",
  };
  if (token) headers.Authorization = `Bearer ${token}`;
  return SELF.fetch(`http://localhost${path}`, {
    method: "POST",
    headers,
    body: JSON.stringify(body),
  });
}

async function linkUser(googleSub = GOOGLE_SUB, userId = "user_test_123") {
  const db = getDb(env.DB);
  await db
    .insert(gmailAddonLinks)
    .values({ googleSub, clerkUserId: userId, email: "test@example.com" })
    .onConflictDoNothing();
}

describe("Gmail add-on", () => {
  beforeAll(async () => {
    ({ privateKey, publicKey } = await generateKeyPair("RS256", {
      extractable: true,
    }));
    // Route the middleware's verification at our local key instead of Google.
    const resolver: JWTVerifyGetKey = async () => publicKey;
    __setGoogleJwksForTest(resolver);
  });

  afterAll(() => {
    __setGoogleJwksForTest(undefined);
  });

  beforeEach(async () => {
    await cleanDb();
    mockGetUserList.mockReset();
    mockGetUserList.mockResolvedValue({ data: [], totalCount: 0 });
    await seedUser();
  });

  describe("auth", () => {
    it("rejects a request with no bearer token", async () => {
      const res = await post("/gmail-addon/homepage", null);
      expect(res.status).toBe(401);
    });

    it("rejects a token minted for a different audience", async () => {
      const token = await idToken({}, { audience: "https://evil.example/x" });
      const res = await post("/gmail-addon/homepage", token);
      expect(res.status).toBe(401);
    });
  });

  describe("homepage", () => {
    it("returns a connect card when the Google identity is unlinked", async () => {
      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;
      expect(card.header.title).toBe("Connect Nylon");
      const buttons = card.sections[0].widgets[1].buttonList.buttons;
      expect(buttons[0].onClick.openLink.url).toContain(
        "/connect/gmail-addon?state=",
      );
      // A refresh button re-invokes the add-on after linking in the browser.
      expect(buttons[1].onClick.action.function).toContain(
        "/gmail-addon/actions/refresh",
      );
    });

    it("auto-links by matching Google external account, then lists open todos", async () => {
      mockGetUserList.mockResolvedValue({
        data: [
          {
            id: "user_test_123",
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
      await seedTodo("11111111-1111-1111-1111-111111111111", "user_test_123", {
        title: "Open one",
        position: "a0",
      });

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;
      // No card header: the panel's own header says Nylon.
      expect(card.header).toBeUndefined();
      // A link row was recorded so future calls skip the Clerk lookup.
      const db = getDb(env.DB);
      const [link] = await db
        .select()
        .from(gmailAddonLinks)
        .where(eq(gmailAddonLinks.googleSub, GOOGLE_SUB));
      expect(link.clerkUserId).toBe("user_test_123");
      // The open todo appears under its list's own section header.
      const openSection = section(card, "Today");
      expect(openSection.widgets[0].decoratedText.text).toBe("Open one");
    });

    it("does not auto-link when the Google email is unverified", async () => {
      // A Clerk user with a matching Google account exists...
      mockGetUserList.mockResolvedValue({
        data: [
          {
            id: "user_test_123",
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
      // ...but the token's email isn't verified, so auto-link must not proceed.
      const token = await idToken({ email_verified: false });
      const res = await post("/gmail-addon/homepage", token);
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      expect(body.action.navigations[0].pushCard.header.title).toBe(
        "Connect Nylon",
      );
      const db = getDb(env.DB);
      const links = await db
        .select()
        .from(gmailAddonLinks)
        .where(eq(gmailAddonLinks.googleSub, GOOGLE_SUB));
      expect(links).toHaveLength(0);
    });

    it("lists open top-level todos, leaving out ones done a while ago", async () => {
      await linkUser();
      await seedTodo("22222222-2222-2222-2222-222222222222", "user_test_123", {
        title: "Still open",
        position: "a0",
      });
      await seedTodo("33333333-3333-3333-3333-333333333333", "user_test_123", {
        title: "Already done",
        completed: true,
        position: "a1",
        // Past the 10-minute window that keeps a ticked row on the card.
        updatedAt: new Date(Date.now() - 20 * 60 * 1000),
      });

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;
      const openSection = section(card, "Today");
      expect(rowTitles(openSection)).toEqual(["Still open"]);
    });

    it("shows Today and This week as rows and Someday as a count", async () => {
      await linkUser();
      const thisWeekId = await getTimeListId("thisWeek");
      const somedayId = await getSomedayListId();
      await seedTodo("66666666-6666-6666-6666-666666666666", "user_test_123", {
        title: "In Today",
        position: "a0",
      });
      await seedTodo("99999999-9999-9999-9999-999999999999", "user_test_123", {
        title: "In This week",
        position: "a0",
        listId: thisWeekId,
      });
      for (const id of ["77777777", "77777778"]) {
        await seedTodo(`${id}-7777-7777-7777-777777777777`, "user_test_123", {
          title: "In Someday",
          position: "a0",
          listId: somedayId,
        });
      }

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;

      // Composer first, then the time sections; Someday collapsed with a count.
      expect(card.sections.map((s: any) => s.header)).toEqual([
        undefined,
        "Today · 1",
        "This week · 1",
        "Someday · 2",
      ]);
      expect(rowTitles(section(card, "Today"))).toEqual(["In Today"]);
      expect(rowTitles(section(card, "This week"))).toEqual(["In This week"]);

      // Someday is collapsed to its header, with tick rows inside.
      const someday = section(card, "Someday · 2");
      expect(someday.collapsible).toBe(true);
      expect(someday.uncollapsibleWidgetsCount).toBe(0);
      expect(rowTitles(someday)).toEqual(["In Someday", "In Someday"]);

      // Rows tick to done through the toggle action.
      const row = section(card, "Today").widgets[0].decoratedText;
      expect(row.switchControl.controlType).toBe("CHECKBOX");
      expect(row.switchControl.onChangeAction.function).toContain(
        "/gmail-addon/actions/toggle",
      );
      expect(row.switchControl.onChangeAction.parameters).toEqual([
        { key: "todoId", value: "66666666-6666-6666-6666-666666666666" },
      ]);
    });

    it("orders the composer dropdown Today, This week, Someday, then lists", async () => {
      await linkUser();
      const db = getDb(env.DB);
      // A list created before the time lists' positions still sorts after them.
      await db.insert(lists).values({
        id: "list-groceries",
        userId: "user_test_123",
        name: "Groceries",
        kind: "custom",
        position: "0",
      });

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;

      const listInput = card.sections[0].widgets[1].selectionInput;
      expect(listInput.items.map((i: any) => i.text)).toEqual([
        "Today",
        "This week",
        "Someday",
        "Groceries",
      ]);
      const selected = listInput.items.filter((i: any) => i.selected);
      expect(selected.map((i: any) => i.text)).toEqual(["Today"]);
    });

    it("shows each list with open todos as a collapsed section, in order", async () => {
      await linkUser();
      const db = getDb(env.DB);
      await db.insert(lists).values([
        {
          id: "list-studio",
          userId: "user_test_123",
          name: "Studio",
          kind: "custom",
          position: "b1",
        },
        {
          id: "list-groceries",
          userId: "user_test_123",
          name: "Groceries",
          kind: "custom",
          position: "b0",
        },
        {
          id: "list-empty",
          userId: "user_test_123",
          name: "Empty",
          kind: "custom",
          position: "b2",
        },
      ]);
      await seedTodo("eeeeeeee-0000-0000-0000-000000000001", "user_test_123", {
        title: "Parmesan",
        listId: "list-groceries",
      });
      await seedTodo("eeeeeeee-0000-0000-0000-000000000002", "user_test_123", {
        title: "Mix the EP",
        listId: "list-studio",
      });

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;

      expect(card.sections.slice(3).map((s: any) => s.header)).toEqual([
        "Someday · 0",
        "Groceries · 1",
        "Studio · 1",
      ]);
      const groceries = section(card, "Groceries · 1");
      expect(groceries.collapsible).toBe(true);
      expect(rowTitles(groceries)).toEqual(["Parmesan"]);
      expect(
        groceries.widgets[0].decoratedText.switchControl.onChangeAction
          .function,
      ).toContain("/gmail-addon/actions/toggle");
    });

    it("labels due days the way the apps do", async () => {
      await linkUser();
      const rows: [string, Date | null, boolean, Recurrence | null][] = [
        ["Overdue", dueIn(-3), false, null],
        ["Due today", dueIn(0), false, null],
        ["Due tomorrow", dueIn(1), false, null],
        ["Pinned, no due", null, true, null],
        ["Weekly, due today", dueIn(0), false, { frequency: "weekly" }],
      ];
      for (const [i, [title, dueDate, pinned, recurrence]] of rows.entries()) {
        await seedTodo(
          `bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb${i}`,
          "user_test_123",
          { title, dueDate, pinned, recurrence, position: `a${i}` },
        );
      }

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;

      const labels = Object.fromEntries(
        section(card, "Today")
          .widgets.filter((w: any) => w.decoratedText?.switchControl)
          .map((w: any) => [
            w.decoratedText.text,
            w.decoratedText.bottomLabel ?? null,
          ]),
      );
      expect(labels).toEqual({
        Overdue: "3 days overdue",
        "Due today": "Today",
        "Due tomorrow": "Tomorrow",
        "Pinned, no due": "Pinned",
        "Weekly, due today": "Today · Weekly",
      });

      // A repeat's row says which occurrence it shows; a plain row doesn't.
      const params = Object.fromEntries(
        section(card, "Today")
          .widgets.filter((w: any) => w.decoratedText?.switchControl)
          .map((w: any) => [
            w.decoratedText.text,
            w.decoratedText.switchControl.onChangeAction.parameters,
          ]),
      );
      expect(params["Weekly, due today"]).toEqual([
        { key: "todoId", value: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb4" },
        { key: "due", value: String(dueIn(0).getTime()) },
      ]);
      expect(params["Due today"]).toEqual([
        { key: "todoId", value: "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbb1" },
      ]);
    });

    it("writes the empty lines instead of leaving sections blank", async () => {
      await linkUser();
      const thisWeekId = await getTimeListId("thisWeek");
      await seedTodo("cccccccc-cccc-cccc-cccc-cccccccccccc", "user_test_123", {
        title: "Later",
        listId: thisWeekId,
      });

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;

      // The waiting count on a second line, with no period, as the apps
      // draw it under the words.
      expect(section(card, "Today").widgets[0].textParagraph.text).toBe(
        "Nothing today.<br>1 waiting in this week",
      );
      expect(section(card, "Someday · 0").widgets[0].textParagraph.text).toBe(
        "Nothing here yet.",
      );
    });

    it("points an empty This week at Someday when it has todos", async () => {
      await linkUser();
      const somedayId = await getTimeListId("someday");
      await seedTodo("eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee", "user_test_123", {
        title: "Read Piranesi",
        listId: somedayId,
      });

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;

      // This week is empty too, so Today has nothing waiting to name.
      expect(section(card, "Today").widgets[0].textParagraph.text).toBe(
        "Nothing today.",
      );
      expect(section(card, "This week").widgets[0].textParagraph.text).toBe(
        "A clear week.<br>1 waiting in someday",
      );
    });

    it("escapes a title so it can't inject card markup", async () => {
      await linkUser();
      await seedTodo("dddddddd-dddd-dddd-dddd-dddddddddddd", "user_test_123", {
        title: "<b>Bold</b> & co",
      });

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;
      expect(rowTitles(section(card, "Today"))).toEqual([
        "&lt;b&gt;Bold&lt;/b&gt; &amp; co",
      ]);
    });

    it("caps a long Today and links to the rest", async () => {
      await linkUser();
      for (let i = 0; i < 12; i++) {
        const n = i.toString(16).padStart(2, "0");
        await seedTodo(
          `aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa${n}`,
          "user_test_123",
          {
            title: `Today ${i}`,
            position: `a${n}`,
          },
        );
      }

      const token = await idToken();
      const res = await post("/gmail-addon/homepage", token);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;

      const today = section(card, "Today");
      expect(rowTitles(today)).toHaveLength(8);
      const more = today.widgets.at(-1).decoratedText;
      expect(more.text).toBe("4 more in today");
      expect(more.button.onClick.openLink.url).toMatch(/^https?:\/\//);
    });
  });

  describe("contextual", () => {
    it("pre-fills the card from the subject and carries the thread permalink", async () => {
      await linkUser();
      const token = await idToken();
      const res = await post("/gmail-addon/contextual", token, {
        gmail: {
          messageId: "m1",
          threadId: "thread-xyz",
          subject: "Reply to Sam",
        },
      });
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      const card = body.action.navigations[0].pushCard;
      expect(card.header.title).toBe("Add to Nylon");
      expect(card.sections[0].widgets[0].textInput.value).toBe("Reply to Sam");
      // The same list dropdown as the composer, defaulting to Today.
      const listInput = card.sections[0].widgets[1].selectionInput;
      expect(listInput.items.find((i: any) => i.selected).text).toBe("Today");
      // The open email, as a row.
      expect(card.sections[0].widgets[2].decoratedText).toEqual({
        topLabel: "Attached as a link",
        text: "Reply to Sam",
        wrapText: true,
      });
      const button = card.sections[0].widgets.at(-1).buttonList.buttons[0];
      expect(button.onClick.action.parameters).toEqual([
        {
          key: "permalink",
          value: "https://mail.google.com/mail/u/0/#all/thread-xyz",
        },
        { key: "subject", value: "Reply to Sam" },
      ]);
    });
  });

  describe("contextual, reading the open email", () => {
    afterEach(() => vi.restoreAllMocks());

    const event = {
      gmail: {
        messageId: "m1",
        threadId: "thread-xyz",
        accessToken: "message-token",
      },
      authorizationEventObject: { userOAuthToken: "user-token" },
    };

    it("titles the todo from the email and says who sent it and when", async () => {
      await linkUser();
      const sent = new Date();
      const gmail = vi.spyOn(globalThis, "fetch").mockImplementation(async () =>
        Response.json({
          internalDate: String(sent.getTime()),
          payload: {
            headers: [
              { name: "Subject", value: "Q3 planning notes" },
              { name: "From", value: "Sam Lee <sam@example.com>" },
            ],
          },
        }),
      );
      const res = await post("/gmail-addon/contextual", await idToken(), event);
      const card = (await res.json<any>()).action.navigations[0].pushCard;
      const [input, , row] = card.sections[0].widgets;
      expect(input.textInput.value).toBe("Q3 planning notes");
      expect(row.decoratedText.text).toBe("Q3 planning notes");
      expect(row.decoratedText.bottomLabel).toMatch(
        /^From Sam Lee · \w{3} \d{1,2}$/,
      );
      expect(String(gmail.mock.calls[0][0])).toContain(
        "gmail.googleapis.com/gmail/v1/users/me/messages/m1",
      );
      // Add carries them along, so the card after it doesn't read Gmail again.
      const add = card.sections[0].widgets.at(-1).buttonList.buttons[0];
      expect(add.onClick.action.parameters.map((p: any) => p.key)).toEqual([
        "permalink",
        "subject",
        "from",
        "date",
      ]);
    });

    it("falls back when Gmail can't be read", async () => {
      await linkUser();
      vi.spyOn(globalThis, "fetch").mockImplementation(
        async () => new Response("", { status: 401 }),
      );
      const res = await post("/gmail-addon/contextual", await idToken(), event);
      expect(res.status).toBe(200);
      const card = (await res.json<any>()).action.navigations[0].pushCard;
      const [input, , row] = card.sections[0].widgets;
      expect(input.textInput.value).toBe("Follow up on email");
      expect(row.decoratedText.text).toBe("This email");
    });
  });

  describe("actions", () => {
    it("quick-add creates a todo through the smart-create path", async () => {
      await linkUser();
      const token = await idToken();
      const res = await post("/gmail-addon/actions/quick-add", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: ["Buy stamps"] } },
          },
        },
      });
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      // Action responses update the card and flash a toast.
      expect(body.renderActions.action.notification.text).toBe(
        "Added to today",
      );

      const db = getDb(env.DB);
      const rows = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(rows).toHaveLength(1);
      expect(rows[0].title).toBe("Buy stamps");
    });

    it("quick-add runs the typed-date parser", async () => {
      await linkUser();
      const token = await idToken();
      const res = await post("/gmail-addon/actions/quick-add", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: ["Buy stamps tomorrow"] } },
          },
        },
      });
      const body = await res.json<any>();
      expect(body.renderActions.action.notification.text).toBe(
        "Added to today · due tomorrow",
      );

      const [row] = await getDb(env.DB)
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(row.title).toBe("Buy stamps");
      expect(row.dueDate).not.toBeNull();
    });

    it("quick-add places the todo in the selected list", async () => {
      await linkUser();
      const somedayId = await getSomedayListId();
      const token = await idToken();
      const res = await post("/gmail-addon/actions/quick-add", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: ["Buy stamps"] } },
            listId: { stringInputs: { value: [somedayId] } },
          },
        },
      });
      expect(res.status).toBe(200);

      const db = getDb(env.DB);
      const [row] = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(row.listId).toBe(somedayId);
    });

    it("quick-add to one of your lists names it as written, even one called Today", async () => {
      await linkUser();
      const db = getDb(env.DB);
      await db.insert(lists).values([
        {
          id: "list-groceries",
          userId: "user_test_123",
          name: "Groceries",
          kind: "custom",
          position: "a5",
        },
        {
          id: "list-mine",
          userId: "user_test_123",
          name: "Today",
          kind: "custom",
          position: "a6",
        },
      ]);
      const token = await idToken();
      for (const [listId, toast] of [
        ["list-groceries", "Added to Groceries"],
        ["list-mine", "Added to Today"],
      ]) {
        const res = await post("/gmail-addon/actions/quick-add", token, {
          commonEventObject: {
            formInputs: {
              todoText: { stringInputs: { value: ["Buy stamps"] } },
              listId: { stringInputs: { value: [listId] } },
            },
          },
        });
        const body = await res.json<any>();
        expect(body.renderActions.action.notification.text).toBe(toast);
      }
    });

    it("falls back to Today when the selected list isn't the user's own", async () => {
      await linkUser();
      await seedUser("user_other_456", "other@example.com");
      const otherSomedayId = await getSomedayListId("user_other_456");
      const token = await idToken();
      const res = await post("/gmail-addon/actions/quick-add", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: ["Buy stamps"] } },
            listId: { stringInputs: { value: [otherSomedayId] } },
          },
        },
      });
      expect(res.status).toBe(200);

      const db = getDb(env.DB);
      const [row] = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      const todayId = await getTodayListId();
      expect(row.listId).toBe(todayId);
    });

    it("rejects an over-length quick-add without creating a todo", async () => {
      await linkUser();
      const token = await idToken();
      const res = await post("/gmail-addon/actions/quick-add", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: ["a".repeat(10001)] } },
          },
        },
      });
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      expect(body.renderActions.action.notification.text).toBe(
        "That todo is too long",
      );
      const db = getDb(env.DB);
      const rows = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(rows).toHaveLength(0);
    });

    it("answers an empty quick-add with Type a todo first", async () => {
      await linkUser();
      const token = await idToken();
      const res = await post("/gmail-addon/actions/quick-add", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: [""] } },
          },
        },
      });
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      expect(body.renderActions.action.notification.text).toBe(
        "Type a todo first",
      );
      const db = getDb(env.DB);
      const rows = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(rows).toHaveLength(0);
    });

    it("answers an empty add-from-message with the same Type a todo first", async () => {
      await linkUser();
      const token = await idToken();
      const res = await post("/gmail-addon/actions/add-from-message", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: [""] } },
          },
          parameters: {
            permalink: "https://mail.google.com/mail/u/0/#all/thread-xyz",
            subject: "Q3 planning notes",
          },
        },
      });
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      expect(body.renderActions.action.notification.text).toBe(
        "Type a todo first",
      );
      const db = getDb(env.DB);
      const rows = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(rows).toHaveLength(0);
    });

    it("normalizes a bare-string form input value instead of indexing a char", async () => {
      await linkUser();
      const token = await idToken();
      const res = await post("/gmail-addon/actions/quick-add", token, {
        commonEventObject: {
          formInputs: {
            // Google normally sends an array; a bare string must not become "B".
            todoText: { stringInputs: { value: "Bare string todo" } },
          },
        },
      });
      expect(res.status).toBe(200);
      const db = getDb(env.DB);
      const rows = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(rows).toHaveLength(1);
      expect(rows[0].title).toBe("Bare string todo");
    });

    it("add-from-message attaches the permalink as the todo URL with the subject", async () => {
      await linkUser();
      const token = await idToken();
      const res = await post("/gmail-addon/actions/add-from-message", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: ["Reply to Sam"] } },
          },
          parameters: {
            permalink: "https://mail.google.com/mail/u/0/#all/thread-xyz",
            subject: "Q3 planning notes",
          },
        },
      });
      expect(res.status).toBe(200);

      const db = getDb(env.DB);
      const [todo] = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(todo.title).toBe("Reply to Sam");
      const urls = await db
        .select()
        .from(todoUrls)
        .where(eq(todoUrls.todoId, todo.id));
      expect(urls).toHaveLength(1);
      expect(urls[0].url).toBe(
        "https://mail.google.com/mail/u/0/#all/thread-xyz",
      );
      // The subject rides through as the link's title/siteName, and the link is
      // stored already-settled so no doomed metadata fetch runs against Gmail.
      expect(urls[0].title).toBe("Q3 planning notes");
      expect(urls[0].siteName).toBe("Gmail");
      expect(urls[0].fetchStatus).toBe("fetched");
    });

    it("add-from-message fetches a typed link but not the permalink", async () => {
      resetUrlMetadataMock();
      mockFetchUrlMetadata({ title: "The deck" });
      await linkUser();
      const token = await idToken();
      const permalink = "https://mail.google.com/mail/u/0/#all/thread-xyz";
      const res = await post("/gmail-addon/actions/add-from-message", token, {
        commonEventObject: {
          formInputs: {
            todoText: {
              stringInputs: { value: ["Read https://example.com/deck"] },
            },
          },
          parameters: { permalink, subject: "Q3 planning notes" },
        },
      });
      expect(res.status).toBe(200);

      const db = getDb(env.DB);
      const [todo] = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      const linkRows = () =>
        db.select().from(todoUrls).where(eq(todoUrls.todoId, todo.id));
      await vi.waitFor(async () => {
        const typed = (await linkRows()).find(
          (u) => u.url === "https://example.com/deck",
        );
        expect(typed?.fetchStatus).toBe("fetched");
        expect(typed?.title).toBe("The deck");
      });

      expect(fetchUrlMetadataResult).toHaveBeenCalledExactlyOnceWith(
        "https://example.com/deck",
      );
      const mail = (await linkRows()).find((u) => u.url === permalink);
      expect(mail?.fetchStatus).toBe("fetched");
      expect(mail?.title).toBe("Q3 planning notes");
    });

    it("drops a non-http permalink instead of persisting a javascript: URL", async () => {
      await linkUser();
      const token = await idToken();
      const res = await post("/gmail-addon/actions/add-from-message", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: ["Reply to Sam"] } },
          },
          // A caller-supplied permalink is untrusted input; a javascript: URL
          // must not reach a persisted, clickable todo URL.
          parameters: { permalink: "javascript:alert(document.cookie)" },
        },
      });
      expect(res.status).toBe(200);

      const db = getDb(env.DB);
      const [todo] = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(todo.title).toBe("Reply to Sam");
      const urls = await db
        .select()
        .from(todoUrls)
        .where(eq(todoUrls.todoId, todo.id));
      expect(urls).toHaveLength(0);
    });

    it("toggle marks an open todo complete", async () => {
      await linkUser();
      const todoId = "44444444-4444-4444-4444-444444444444";
      await seedTodo(todoId, "user_test_123", {
        title: "Tick me",
        completed: false,
      });

      const token = await idToken();
      const res = await post("/gmail-addon/actions/toggle", token, {
        commonEventObject: { parameters: { todoId } },
      });
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      expect(body.renderActions.action.notification.text).toBe("Done");

      const db = getDb(env.DB);
      const [todo] = await db.select().from(todos).where(eq(todos.id, todoId));
      expect(todo.completed).toBe(true);
    });

    it("add-from-message runs the typed-date parser and keeps mid-title words", async () => {
      await linkUser();
      const thisWeekId = await getTimeListId("thisWeek");
      const token = await idToken();
      const headers: string[] = [];
      for (const text of ["Reply to Sam tomorrow", "Ask about Sunday lunch"]) {
        const res = await post("/gmail-addon/actions/add-from-message", token, {
          commonEventObject: {
            formInputs: {
              todoText: { stringInputs: { value: [text] } },
              listId: { stringInputs: { value: [thisWeekId] } },
            },
          },
        });
        const body = await res.json<any>();
        headers.push(
          body.renderActions.action.navigations[0].updateCard.sections[0]
            .header,
        );
      }
      // The card confirms the typed date in quick add's words.
      expect(headers).toEqual([
        "Added to this week · due tomorrow",
        "Added to this week",
      ]);

      const rows = await getDb(env.DB)
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      const byTitle = Object.fromEntries(rows.map((r) => [r.title, r]));
      expect(byTitle["Reply to Sam"].dueDate).not.toBeNull();
      // A weekday only counts at the end, so this stays a title.
      expect(byTitle["Ask about Sunday lunch"].dueDate).toBeNull();
      // The dropdown's list is honoured, as on the homepage composer.
      expect(rows.every((r) => r.listId === thisWeekId)).toBe(true);
    });

    it("toggle on a repeat says when it's next", async () => {
      await linkUser();
      const todoId = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeee";
      await seedTodo(todoId, "user_test_123", {
        title: "Water plants",
        dueDate: dueIn(0),
        recurrence: { frequency: "daily" },
      });

      const token = await idToken();
      const res = await post("/gmail-addon/actions/toggle", token, {
        commonEventObject: { parameters: { todoId } },
      });
      const body = await res.json<any>();
      expect(body.renderActions.action.notification.text).toBe(
        "Done · next Tomorrow",
      );
    });

    it("toggle on a repeat that moves on says which list, lowercase", async () => {
      await linkUser();
      const todoId = "eeeeeeee-eeee-eeee-eeee-eeeeeeeeeeef";
      await seedTodo(todoId, "user_test_123", {
        title: "Call Mum",
        dueDate: dueIn(0),
        recurrence: { frequency: "weekly" },
      });

      const token = await idToken();
      const res = await post("/gmail-addon/actions/toggle", token, {
        commonEventObject: { parameters: { todoId } },
      });
      const body = await res.json<any>();
      expect(body.renderActions.action.notification.text).toMatch(
        /^Done · next .+, in this week$/,
      );
    });

    describe("ticking a repeat for the occurrence its card showed", () => {
      const todoId = "e0e0e0e0-e0e0-e0e0-e0e0-e0e0e0e0e0e0";
      const DAY = 24 * 60 * 60 * 1000;

      const tick = async (due: Date) =>
        (
          await post("/gmail-addon/actions/toggle", await idToken(), {
            commonEventObject: {
              parameters: { todoId, due: String(due.getTime()) },
              formInputs: {
                [`done_${todoId}`]: { stringInputs: { value: ["done"] } },
              },
            },
          })
        ).json<any>();

      const storedDue = async () => {
        const [row] = await getDb(env.DB)
          .select()
          .from(todos)
          .where(eq(todos.id, todoId));
        return row.dueDate;
      };

      const seedRepeat = (dueDate: Date) =>
        seedTodo(todoId, "user_test_123", {
          title: "Water plants",
          dueDate,
          recurrence: { frequency: "daily" },
        });

      it("moves it on once when ticked twice", async () => {
        await linkUser();
        await seedRepeat(dueIn(0));

        for (let i = 0; i < 2; i++) {
          const body = await tick(dueIn(0));
          expect(body.renderActions.action.notification.text).toBe(
            "Done · next Tomorrow",
          );
        }
        expect(await storedDue()).toEqual(dueIn(1));
      });

      it("leaves an occurrence already done elsewhere, and says when it's next", async () => {
        await linkUser();
        // Done on web or iOS: it rolled on to tomorrow. This card shows today.
        await seedRepeat(dueIn(1));

        const body = await tick(dueIn(0));
        expect(body.renderActions.action.notification.text).toBe(
          "Done · next Tomorrow",
        );
        expect(await storedDue()).toEqual(dueIn(1));
      });

      it("leaves a repeat moved by hand elsewhere, and names its day", async () => {
        await linkUser();
        await seedRepeat(dueIn(3));

        const body = await tick(dueIn(0));
        const day = dueLabel(dueIn(3), new Date(), "UTC").text;
        expect(body.renderActions.action.notification.text).toBe(
          `Done · next ${day}`,
        );
        expect(await storedDue()).toEqual(dueIn(3));
      });

      it("moves on again from the refreshed card's occurrence", async () => {
        await linkUser();
        await seedRepeat(dueIn(0));

        const body = await tick(dueIn(0));
        const card = body.renderActions.action.navigations[0].updateCard;
        const row = card.sections
          .flatMap((s: any) => s.widgets)
          .find(
            (w: any) =>
              w.decoratedText?.switchControl?.onChangeAction.parameters[0]
                .value === todoId,
          );
        const due =
          row.decoratedText.switchControl.onChangeAction.parameters.find(
            (p: any) => p.key === "due",
          ).value;
        expect(Number(due)).toBe(dueIn(0).getTime() + DAY);

        await tick(new Date(Number(due)));
        expect(await storedDue()).toEqual(dueIn(2));
      });
    });

    it("keeps a ticked todo on the card, struck through, until unticked", async () => {
      await linkUser();
      const todoId = "55555555-5555-5555-5555-555555555555";
      await seedTodo(todoId, "user_test_123", {
        title: "Tick me",
        position: "a0",
      });
      await seedTodo("55555555-5555-5555-5555-555555555556", "user_test_123", {
        title: "Next",
        position: "a1",
      });
      const token = await idToken();
      const toggle = () =>
        post("/gmail-addon/actions/toggle", token, {
          commonEventObject: { parameters: { todoId } },
        });

      // Tick: done in the store, still in place on the card, checked.
      let body = await (await toggle()).json<any>();
      expect(body.renderActions.action.notification.text).toBe("Done");
      let card = body.renderActions.action.navigations[0].updateCard;
      let today = section(card, "Today");
      // The count is what's left to do.
      expect(today.header).toBe("Today · 1");
      expect(rowTitles(today)).toEqual(["<s>Tick me</s>", "Next"]);
      expect(today.widgets[0].decoratedText.switchControl.selected).toBe(true);
      const db = getDb(env.DB);
      let [row] = await db.select().from(todos).where(eq(todos.id, todoId));
      expect(row.completed).toBe(true);

      // Untick: not done again.
      body = await (await toggle()).json<any>();
      expect(body.renderActions.action.notification.text).toBe("Back in today");
      card = body.renderActions.action.navigations[0].updateCard;
      today = section(card, "Today");
      expect(today.header).toBe("Today · 2");
      expect(rowTitles(today)).toEqual(["Tick me", "Next"]);
      expect(today.widgets[0].decoratedText.switchControl.selected).toBe(false);
      [row] = await db.select().from(todos).where(eq(todos.id, todoId));
      expect(row.completed).toBe(false);
    });

    it("a tick on a stale card leaves a todo finished elsewhere done", async () => {
      await linkUser();
      const todoId = "56565656-5656-5656-5656-565656565656";
      // Finished on web or iOS a moment ago; this card still shows it open.
      await seedTodo(todoId, "user_test_123", {
        title: "Done elsewhere",
        completed: true,
      });
      const token = await idToken();
      const tick = () =>
        post("/gmail-addon/actions/toggle", token, {
          commonEventObject: {
            parameters: { todoId },
            formInputs: {
              [`done_${todoId}`]: { stringInputs: { value: ["done"] } },
            },
          },
        });

      // Ticking says done, and doing it twice changes nothing.
      for (let i = 0; i < 2; i++) {
        const body = await (await tick()).json<any>();
        expect(body.renderActions.action.notification.text).toBe("Done");
        const [row] = await getDb(env.DB)
          .select()
          .from(todos)
          .where(eq(todos.id, todoId));
        expect(row.completed).toBe(true);
      }
    });

    it("gives each row's checkbox a value, so a tick says what it means", async () => {
      await linkUser();
      const todoId = "57575757-5757-5757-5757-575757575757";
      await seedTodo(todoId, "user_test_123", { title: "Row" });
      const res = await post("/gmail-addon/homepage", await idToken());
      const card = (await res.json<any>()).action.navigations[0].pushCard;
      const control = section(card, "Today").widgets[0].decoratedText
        .switchControl;
      expect(control.name).toBe(`done_${todoId}`);
      expect(control.value).toBe("done");
    });

    it("drops a ticked todo from the card once the window has passed", async () => {
      await linkUser();
      await seedTodo("88888888-8888-8888-8888-888888888881", "user_test_123", {
        title: "Just now",
        completed: true,
        position: "a0",
        updatedAt: new Date(Date.now() - 9 * 60 * 1000),
      });
      await seedTodo("88888888-8888-8888-8888-888888888882", "user_test_123", {
        title: "Earlier",
        completed: true,
        position: "a1",
        updatedAt: new Date(Date.now() - 11 * 60 * 1000),
      });
      const res = await post("/gmail-addon/homepage", await idToken());
      const card = (await res.json<any>()).action.navigations[0].pushCard;
      expect(rowTitles(section(card, "Today"))).toEqual(["<s>Just now</s>"]);
      expect(section(card, "Today").header).toBe("Today · 0");
    });

    it("makes Add the filled button", async () => {
      await linkUser();
      const res = await post("/gmail-addon/homepage", await idToken());
      const card = (await res.json<any>()).action.navigations[0].pushCard;
      const add = card.sections[0].widgets.at(-1).buttonList.buttons[0];
      expect(add.text).toBe("Add");
      expect(add.type).toBe("FILLED");
    });

    it("add-from-message confirms on the card, with Open in Nylon and Undo", async () => {
      await linkUser();
      const token = await idToken();
      const permalink = "https://mail.google.com/mail/u/0/#all/thread-xyz";
      const res = await post("/gmail-addon/actions/add-from-message", token, {
        commonEventObject: {
          formInputs: {
            todoText: { stringInputs: { value: ["Reply to Sam"] } },
          },
          parameters: { permalink, subject: "Q3 planning notes" },
        },
        gmail: { messageId: "m1", threadId: "thread-xyz" },
      });
      const body = await res.json<any>();
      // Gmail drops its cached homepage, so the todo is there on the way back.
      expect(body.stateChanged).toBe(true);
      // The card stays on the message rather than swapping to the homepage.
      const card = body.renderActions.action.navigations[0].updateCard;
      expect(card.header.title).toBe("Add to Nylon");
      const added = card.sections[0];
      expect(added.header).toBe("Added to today");
      expect(added.widgets[0].decoratedText.text).toBe("Reply to Sam");
      const [open, undo] = added.widgets[1].buttonList.buttons;
      expect(open.text).toBe("Open in Nylon");
      expect(open.onClick.openLink.url).toMatch(/\/today$/);
      expect(undo.text).toBe("Undo");
      expect(undo.onClick.action.function).toContain(
        "/gmail-addon/actions/undo-add",
      );

      const db = getDb(env.DB);
      const [todo] = await db
        .select()
        .from(todos)
        .where(eq(todos.userId, "user_test_123"));
      expect(undo.onClick.action.parameters).toEqual([
        { key: "todoId", value: todo.id },
        { key: "permalink", value: permalink },
        { key: "subject", value: "Q3 planning notes" },
      ]);
      // The composer is still there for another.
      expect(card.sections[1].widgets[0].textInput.value).toBe(
        "Q3 planning notes",
      );
    });

    it("undo-add deletes the todo it made and goes back to the message", async () => {
      await linkUser();
      const todoId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa";
      await seedTodo(todoId, "user_test_123", { title: "Reply to Sam" });
      const res = await post("/gmail-addon/actions/undo-add", await idToken(), {
        commonEventObject: {
          parameters: {
            todoId,
            permalink: "https://mail.google.com/mail/u/0/#all/thread-xyz",
            subject: "Q3 planning notes",
          },
        },
      });
      const body = await res.json<any>();
      expect(body.renderActions.action.notification.text).toBe("Removed");
      expect(body.stateChanged).toBe(true);
      const card = body.renderActions.action.navigations[0].updateCard;
      expect(card.sections).toHaveLength(1);
      expect(card.sections[0].widgets[0].textInput.value).toBe(
        "Q3 planning notes",
      );
      const db = getDb(env.DB);
      const rows = await db.select().from(todos).where(eq(todos.id, todoId));
      expect(rows).toHaveLength(0);
      // A tombstone, so a device's older edit can't bring it back (#890).
      expect((await getTombstone(todoId))?.userId).toBe("user_test_123");
    });

    it("undo-add of a todo that's already gone leaves cached cards alone", async () => {
      await linkUser();
      const res = await post("/gmail-addon/actions/undo-add", await idToken(), {
        commonEventObject: {
          parameters: { todoId: "cccccccc-cccc-cccc-cccc-cccccccccccc" },
        },
      });
      const body = await res.json<any>();
      expect(body.renderActions.action.notification.text).toBe("Removed");
      expect(body.stateChanged).toBeUndefined();
    });

    it("undo-add leaves another user's todo alone", async () => {
      await linkUser();
      await seedUser("user_other_456", "other@example.com");
      const todoId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb";
      await seedTodo(todoId, "user_other_456", { title: "Not yours" });
      await post("/gmail-addon/actions/undo-add", await idToken(), {
        commonEventObject: { parameters: { todoId } },
      });
      const db = getDb(env.DB);
      const rows = await db.select().from(todos).where(eq(todos.id, todoId));
      expect(rows).toHaveLength(1);
      expect(await getTombstone(todoId)).toBeUndefined();
    });

    it("refresh re-shows the connect card when still unlinked", async () => {
      const token = await idToken();
      const res = await post("/gmail-addon/actions/refresh", token);
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      // Action responses update the current card in place.
      const card = body.renderActions.action.navigations[0].updateCard;
      expect(card.header.title).toBe("Connect Nylon");
    });

    it("refresh swaps in the homepage card once linked", async () => {
      await linkUser();
      await seedTodo("55555555-5555-5555-5555-555555555555", "user_test_123", {
        title: "Now visible",
        position: "a0",
      });

      const token = await idToken();
      const res = await post("/gmail-addon/actions/refresh", token);
      expect(res.status).toBe(200);
      const body = await res.json<any>();
      const card = body.renderActions.action.navigations[0].updateCard;
      // No card header: the panel's own header says Nylon.
      expect(card.header).toBeUndefined();
      expect(body.renderActions.action.notification.text).toBe("Connected");
      const openSection = section(card, "Today");
      expect(openSection.widgets[0].decoratedText.text).toBe("Now visible");
    });
  });

  // Every route answers an unlinked Google identity with the connect card,
  // and none of them touch the user's todos on the way.
  describe("unlinked", () => {
    const todoId = "66666666-6666-6666-6666-666666666666";
    // A body each route would act on if the identity were linked.
    const event = {
      commonEventObject: {
        formInputs: { todoText: { stringInputs: { value: ["Buy stamps"] } } },
        parameters: { todoId, subject: "Q3 planning notes" },
      },
      gmail: { threadId: "thread-xyz", subject: "Q3 planning notes" },
    };
    const routes = [
      { path: "/gmail-addon/homepage", asAction: false },
      { path: "/gmail-addon/contextual", asAction: false },
      { path: "/gmail-addon/actions/refresh", asAction: true },
      { path: "/gmail-addon/actions/quick-add", asAction: true },
      { path: "/gmail-addon/actions/add-from-message", asAction: true },
      { path: "/gmail-addon/actions/undo-add", asAction: true },
      { path: "/gmail-addon/actions/toggle", asAction: true },
    ];

    it.each(routes)(
      "$path answers with the connect card and writes nothing",
      async ({ path, asAction }) => {
        await seedTodo(todoId, "user_test_123", {
          title: "Leave me",
          completed: false,
        });

        const res = await post(path, await idToken(), event);
        expect(res.status).toBe(200);
        const body = await res.json<any>();
        // Triggers push the card; actions update the current one in place.
        const card = asAction
          ? body.renderActions.action.navigations[0].updateCard
          : body.action.navigations[0].pushCard;
        expect(card.header.title).toBe("Connect Nylon");

        const db = getDb(env.DB);
        const rows = await db
          .select()
          .from(todos)
          .where(eq(todos.userId, "user_test_123"));
        expect(rows).toHaveLength(1);
        expect(rows[0].id).toBe(todoId);
        expect(rows[0].completed).toBe(false);
        expect(await db.select().from(gmailAddonLinks)).toHaveLength(0);
      },
    );
  });
});
