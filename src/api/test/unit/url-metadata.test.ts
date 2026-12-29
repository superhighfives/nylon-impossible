import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchUrlMetadataResult,
  MAX_BODY_BYTES,
  readCappedText,
} from "../../src/lib/url-metadata";
import { titleFromUrlMetadata } from "../../src/lib/url-helpers";

// Build minimal HTML with requested meta tags
function makeHtml(parts: {
  ogTitle?: string;
  ogDescription?: string;
  ogSiteName?: string;
  twitterTitle?: string;
  twitterDescription?: string;
  description?: string;
  title?: string;
  icon?: string;
  appleIcon?: string;
}): string {
  const tags: string[] = [];
  if (parts.ogTitle)
    tags.push(`<meta property="og:title" content="${parts.ogTitle}">`);
  if (parts.ogDescription)
    tags.push(
      `<meta property="og:description" content="${parts.ogDescription}">`,
    );
  if (parts.ogSiteName)
    tags.push(`<meta property="og:site_name" content="${parts.ogSiteName}">`);
  if (parts.twitterTitle)
    tags.push(`<meta name="twitter:title" content="${parts.twitterTitle}">`);
  if (parts.twitterDescription)
    tags.push(
      `<meta name="twitter:description" content="${parts.twitterDescription}">`,
    );
  if (parts.description)
    tags.push(`<meta name="description" content="${parts.description}">`);
  if (parts.title) tags.push(`<title>${parts.title}</title>`);
  if (parts.icon) tags.push(`<link rel="icon" href="${parts.icon}">`);
  if (parts.appleIcon)
    tags.push(`<link rel="apple-touch-icon" href="${parts.appleIcon}">`);

  return `<html><head>${tags.join("\n")}</head><body></body></html>`;
}

function stubFetchOk(html: string): void {
  vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(html)));
}

function stubFetchError(err: Error): void {
  vi.stubGlobal("fetch", vi.fn().mockRejectedValue(err));
}

function stubFetchStatus(status: number): void {
  vi.stubGlobal(
    "fetch",
    vi.fn().mockResolvedValue(new Response("", { status })),
  );
}

afterEach(() => {
  vi.unstubAllGlobals();
});

const NULL_METADATA = {
  title: null,
  description: null,
  siteName: null,
  favicon: null,
  image: null,
};

describe("fetchUrlMetadataResult", () => {
  describe("title extraction", () => {
    it("prefers og:title over other sources", async () => {
      stubFetchOk(
        makeHtml({
          ogTitle: "OG Title",
          twitterTitle: "Twitter Title",
          title: "HTML Title",
        }),
      );
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.title).toBe("OG Title");
    });

    it("falls back to twitter:title when og:title is absent", async () => {
      stubFetchOk(
        makeHtml({ twitterTitle: "Twitter Title", title: "HTML Title" }),
      );
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.title).toBe("Twitter Title");
    });

    it("falls back to <title> tag as last resort", async () => {
      stubFetchOk(makeHtml({ title: "HTML Title" }));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.title).toBe("HTML Title");
    });

    it("returns null title when no title found", async () => {
      stubFetchOk(makeHtml({}));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.title).toBeNull();
    });

    it("handles content-before-property attribute order", async () => {
      const html = `<html><head>
        <meta content="Content First Title" property="og:title">
      </head></html>`;
      stubFetchOk(html);
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.title).toBe("Content First Title");
    });

    it("trims whitespace from <title> tag", async () => {
      const html = "<html><head><title>  Trimmed Title  </title></head></html>";
      stubFetchOk(html);
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.title).toBe("Trimmed Title");
    });
  });

  describe("description extraction", () => {
    it("prefers og:description over other sources", async () => {
      stubFetchOk(
        makeHtml({
          ogDescription: "OG Desc",
          twitterDescription: "Twitter Desc",
          description: "Meta Desc",
        }),
      );
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.description).toBe("OG Desc");
    });

    it("falls back to twitter:description", async () => {
      stubFetchOk(
        makeHtml({
          twitterDescription: "Twitter Desc",
          description: "Meta Desc",
        }),
      );
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.description).toBe("Twitter Desc");
    });

    it("falls back to standard meta description", async () => {
      stubFetchOk(makeHtml({ description: "Meta Desc" }));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.description).toBe("Meta Desc");
    });

    it("returns null description when none found", async () => {
      stubFetchOk(makeHtml({}));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.description).toBeNull();
    });
  });

  describe("siteName extraction", () => {
    it("uses og:site_name when present", async () => {
      stubFetchOk(makeHtml({ ogSiteName: "My Site" }));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.siteName).toBe("My Site");
    });

    it("falls back to hostname (without www) when og:site_name is absent", async () => {
      stubFetchOk(makeHtml({}));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://www.example.com/path",
      );
      expect(meta.siteName).toBe("example.com");
    });

    it("preserves subdomain in hostname fallback", async () => {
      stubFetchOk(makeHtml({}));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://api.example.com",
      );
      expect(meta.siteName).toBe("api.example.com");
    });
  });

  describe("favicon extraction", () => {
    it("extracts favicon from link rel=icon with absolute URL", async () => {
      stubFetchOk(makeHtml({ icon: "https://cdn.example.com/icon.png" }));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.favicon).toBe("https://cdn.example.com/icon.png");
    });

    it("resolves relative favicon path against base URL", async () => {
      stubFetchOk(makeHtml({ icon: "/images/favicon.png" }));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com/page",
      );
      expect(meta.favicon).toBe("https://example.com/images/favicon.png");
    });

    it("falls back to apple-touch-icon when no icon link", async () => {
      stubFetchOk(makeHtml({ appleIcon: "/apple-icon.png" }));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.favicon).toBe("https://example.com/apple-icon.png");
    });

    it("falls back to /favicon.ico when no link tags present", async () => {
      stubFetchOk(makeHtml({}));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.favicon).toBe("https://example.com/favicon.ico");
    });

    it("prefers rel=icon over apple-touch-icon", async () => {
      stubFetchOk(makeHtml({ icon: "/icon.png", appleIcon: "/apple.png" }));
      const { metadata: meta } = await fetchUrlMetadataResult(
        "https://example.com",
      );
      expect(meta.favicon).toBe("https://example.com/icon.png");
    });
  });

  describe("error handling", () => {
    it("returns null metadata on network failure", async () => {
      stubFetchError(new Error("Network error"));
      const result = await fetchUrlMetadataResult("https://example.com");
      expect(result).toEqual({ ok: false, metadata: NULL_METADATA });
    });

    it("returns null metadata on 404 response", async () => {
      stubFetchStatus(404);
      const result = await fetchUrlMetadataResult("https://example.com");
      expect(result).toEqual({ ok: false, metadata: NULL_METADATA });
    });

    it("returns null metadata on 500 response", async () => {
      stubFetchStatus(500);
      const result = await fetchUrlMetadataResult("https://example.com");
      expect(result).toEqual({ ok: false, metadata: NULL_METADATA });
    });

    it("returns null metadata when reading the body throws", async () => {
      const body = new ReadableStream({
        pull(controller) {
          controller.error(new Error("body read failed"));
        },
      });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));
      const result = await fetchUrlMetadataResult("https://example.com");
      expect(result).toEqual({ ok: false, metadata: NULL_METADATA });
    });
  });

  describe("body cap", () => {
    it("reads at most 512 KiB of an endless body, cancels the rest, and keeps its <head>", async () => {
      const encoder = new TextEncoder();
      const filler = encoder.encode("x".repeat(64 * 1024));
      let pulled = 0;
      let cancelled = false;
      const body = new ReadableStream<Uint8Array>({
        start(controller) {
          controller.enqueue(
            encoder.encode(makeHtml({ ogTitle: "Huge File" }).slice(0, -14)),
          );
        },
        pull(controller) {
          pulled += filler.byteLength;
          controller.enqueue(filler);
        },
        cancel() {
          cancelled = true;
        },
      });
      vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(body)));

      const result = await fetchUrlMetadataResult(
        "https://downloads.example.com/big.iso",
      );

      expect(result.ok).toBe(true);
      expect(result.metadata.title).toBe("Huge File");
      expect(result.metadata.siteName).toBe("downloads.example.com");
      expect(cancelled).toBe(true);
      // A chunk or two of read-ahead past the cap, never the whole stream.
      expect(pulled).toBeLessThan(MAX_BODY_BYTES + 4 * filler.byteLength);
    });

    it("stops readCappedText at the cap", async () => {
      const text = await readCappedText(new Response("abcdef"), 4);
      expect(text).toBe("abcd");
    });
  });

  describe("request behaviour", () => {
    it("sends NylonBot User-Agent header", async () => {
      const mockFetchFn = vi
        .fn()
        .mockResolvedValue(new Response("<title>Test</title>"));
      vi.stubGlobal("fetch", mockFetchFn);

      await fetchUrlMetadataResult("https://example.com");

      expect(mockFetchFn).toHaveBeenCalledWith(
        "https://example.com",
        expect.objectContaining({
          headers: { "User-Agent": "NylonBot/1.0" },
        }),
      );
    });

    it("follows redirects", async () => {
      const mockFetchFn = vi
        .fn()
        .mockResolvedValue(new Response("<title>Redirected Page</title>"));
      vi.stubGlobal("fetch", mockFetchFn);

      await fetchUrlMetadataResult("https://example.com");

      expect(mockFetchFn).toHaveBeenCalledWith(
        "https://example.com",
        expect.objectContaining({ redirect: "follow" }),
      );
    });
  });

  describe("tweet syndication", () => {
    const TWEET_URL = "https://x.com/nifinet/status/2072704249663004773?s=46";

    it("pulls tweet text, author, and image from the syndication endpoint", async () => {
      const stub = vi.fn().mockResolvedValue(
        Response.json({
          text: "Just shipped a thing",
          user: { name: "Nicolas Finet", screen_name: "nifinet" },
          photos: [{ url: "https://pbs.twimg.com/media/abc.jpg" }],
        }),
      );
      vi.stubGlobal("fetch", stub);

      const { metadata: meta } = await fetchUrlMetadataResult(TWEET_URL);

      expect(String(stub.mock.calls[0][0])).toContain(
        "cdn.syndication.twimg.com/tweet-result",
      );
      expect(meta.title).toBe("Nicolas Finet (@nifinet)");
      expect(meta.description).toBe("Just shipped a thing");
      expect(meta.siteName).toBe("X");
      expect(meta.image).toBe("https://pbs.twimg.com/media/abc.jpg");
      expect(stub).toHaveBeenCalledTimes(1);
      expect(
        stub.mock.calls.some(([input]) => String(input).includes("fxtwitter")),
      ).toBe(false);
    });

    it("strips a trailing media t.co link from the tweet text", async () => {
      const stub = vi.fn().mockResolvedValue(
        Response.json({
          text: "Check this out https://t.co/LDwScMtine",
          user: { name: "Nicolas Finet", screen_name: "nifinet" },
        }),
      );
      vi.stubGlobal("fetch", stub);

      const { metadata: meta } = await fetchUrlMetadataResult(TWEET_URL);
      expect(meta.description).toBe("Check this out");
    });

    it("uses a null description for a media-only tweet", async () => {
      const stub = vi.fn().mockResolvedValue(
        Response.json({
          text: "https://t.co/LDwScMtine",
          user: { name: "Nicolas Finet", screen_name: "nifinet" },
        }),
      );
      vi.stubGlobal("fetch", stub);

      const { metadata: meta } = await fetchUrlMetadataResult(TWEET_URL);
      expect(meta.description).toBeNull();
      expect(meta.title).toBe("Nicolas Finet (@nifinet)");
    });

    it("falls back to the HTML scrape when syndication and FxTwitter fail", async () => {
      const stub = vi.fn(async (input: RequestInfo | URL) => {
        if (String(input).includes("syndication")) {
          return new Response("", { status: 404 });
        }
        if (String(input).includes("fxtwitter")) {
          return new Response("", { status: 503 });
        }
        return new Response(makeHtml({ ogTitle: "Scraped Title" }));
      });
      vi.stubGlobal("fetch", stub);

      const { metadata: meta } = await fetchUrlMetadataResult(TWEET_URL);

      expect(meta.title).toBe("Scraped Title");
    });

    describe("FxTwitter fallback", () => {
      const urlsFetched = (stub: ReturnType<typeof vi.fn>) =>
        stub.mock.calls.map(([input]) => String(input));

      it("titles a post with FxTwitter's text when syndication misses", async () => {
        const stub = vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes("syndication")) {
            return new Response("", { status: 404 });
          }
          if (url.startsWith("https://api.fxtwitter.com/status/")) {
            return Response.json({
              code: 200,
              tweet: {
                text: "The post's own words https://t.co/abc123",
                author: { name: "Nicolas Finet", screen_name: "nifinet" },
                media: {
                  photos: [{ url: "https://pbs.twimg.com/media/p.jpg" }],
                },
              },
            });
          }
          return new Response(makeHtml({ title: "X" }));
        });
        vi.stubGlobal("fetch", stub);

        const result = await fetchUrlMetadataResult(TWEET_URL);

        expect(result.ok).toBe(true);
        expect(result.metadata).toEqual({
          title: "Nicolas Finet (@nifinet)",
          description: "The post's own words",
          siteName: "X",
          favicon: "https://abs.twimg.com/favicons/twitter.3.ico",
          image: "https://pbs.twimg.com/media/p.jpg",
        });
        expect(urlsFetched(stub)).toContain(
          "https://api.fxtwitter.com/status/2072704249663004773",
        );
        // Neither the user's query string nor the page itself was fetched.
        expect(
          urlsFetched(stub).some((u) => u.startsWith("https://x.com")),
        ).toBe(false);
        expect(titleFromUrlMetadata(TWEET_URL, result.metadata)).toBe(
          "The post's own words",
        );
      });

      it("titles an X Article with the Article's title", async () => {
        const stub = vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes("syndication")) {
            return new Response("", { status: 404 });
          }
          if (url.includes("fxtwitter")) {
            return Response.json({
              code: 200,
              tweet: {
                text: "https://t.co/article1",
                author: { name: "Nicolas Finet", screen_name: "nifinet" },
                article: { title: "How we built the thing" },
              },
            });
          }
          return new Response(makeHtml({ title: "X" }));
        });
        vi.stubGlobal("fetch", stub);

        const { metadata } = await fetchUrlMetadataResult(TWEET_URL);

        expect(metadata.description).toBe("How we built the thing");
        expect(titleFromUrlMetadata(TWEET_URL, metadata)).toBe(
          "How we built the thing",
        );
      });

      it("uses the author line for a media-only post from FxTwitter", async () => {
        const stub = vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes("syndication")) {
            return new Response("", { status: 404 });
          }
          return Response.json({
            code: 200,
            tweet: {
              text: "",
              author: { name: "Nicolas Finet", screen_name: "nifinet" },
            },
          });
        });
        vi.stubGlobal("fetch", stub);

        const { metadata } = await fetchUrlMetadataResult(TWEET_URL);

        expect(metadata.description).toBeNull();
        expect(titleFromUrlMetadata(TWEET_URL, metadata)).toBe(
          "Nicolas Finet (@nifinet)",
        );
      });

      it("keeps the placeholder when syndication, FxTwitter and the page all give nothing", async () => {
        const stub = vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes("syndication")) {
            throw new Error("syndication down");
          }
          if (url.includes("fxtwitter")) {
            return Response.json(
              { code: 404, message: "NOT_FOUND" },
              { status: 404 },
            );
          }
          // What X serves a bot.
          return new Response(makeHtml({ title: "X" }));
        });
        vi.stubGlobal("fetch", stub);

        const result = await fetchUrlMetadataResult(TWEET_URL);

        expect(urlsFetched(stub).some((u) => u.includes("fxtwitter"))).toBe(
          true,
        );
        expect(result.metadata.title).toBe("X");
        expect(titleFromUrlMetadata(TWEET_URL, result.metadata)).toBeNull();
      });

      it("falls through to the scrape when FxTwitter sends something unreadable", async () => {
        const stub = vi.fn(async (input: RequestInfo | URL) => {
          const url = String(input);
          if (url.includes("syndication")) {
            return new Response("", { status: 404 });
          }
          if (url.includes("fxtwitter")) {
            return new Response("<html>not json</html>");
          }
          return new Response(makeHtml({ ogTitle: "Scraped Title" }));
        });
        vi.stubGlobal("fetch", stub);

        const { metadata } = await fetchUrlMetadataResult(TWEET_URL);

        expect(metadata.title).toBe("Scraped Title");
      });
    });
  });
});
