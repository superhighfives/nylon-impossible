/**
 * URL metadata fetching utility
 *
 * Extracts Open Graph, Twitter Card, and standard meta tags from URLs.
 * Used to enrich todo items with link previews.
 */

export interface UrlMetadata {
  title: string | null;
  description: string | null;
  siteName: string | null;
  favicon: string | null;
  image: string | null;
}

const NULL_METADATA: UrlMetadata = {
  title: null,
  description: null,
  siteName: null,
  favicon: null,
  image: null,
};

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
};

/**
 * Decode HTML entities (named like `&amp;` and numeric like `&#039;` / `&#x27;`)
 * so titles/descriptions read as plain text instead of raw markup.
 */
function decodeHtmlEntities(text: string | null): string | null {
  if (!text) return text;
  return text.replace(
    /&(#x?[0-9a-fA-F]+|[a-zA-Z][a-zA-Z0-9]*);/g,
    (match, entity) => {
      if (entity[0] === "#") {
        const isHex = entity[1] === "x" || entity[1] === "X";
        const code = Number.parseInt(
          entity.slice(isHex ? 2 : 1),
          isHex ? 16 : 10,
        );
        if (Number.isNaN(code)) return match;
        try {
          return String.fromCodePoint(code);
        } catch {
          return match;
        }
      }
      return NAMED_ENTITIES[entity] ?? match;
    },
  );
}

/**
 * Extract content from a meta tag by property or name attribute.
 *
 * Handles both `<meta property="og:title">` and `<meta name="description">` patterns.
 */
function extractMeta(html: string, property: string): string | null {
  // Match property="..." or name="..." with content="..."
  // Order can vary: content may come before or after property/name
  const propertyPattern = new RegExp(
    `<meta[^>]+(?:property|name)=["']${property}["'][^>]+content=["']([^"']+)["']`,
    "i",
  );
  const contentFirstPattern = new RegExp(
    `<meta[^>]+content=["']([^"']+)["'][^>]+(?:property|name)=["']${property}["']`,
    "i",
  );

  const propertyMatch = html.match(propertyPattern);
  if (propertyMatch) return propertyMatch[1];

  const contentFirstMatch = html.match(contentFirstPattern);
  if (contentFirstMatch) return contentFirstMatch[1];

  return null;
}

/**
 * Extract the page title from the <title> tag.
 */
function extractTitle(html: string): string | null {
  const match = html.match(/<title[^>]*>([^<]+)<\/title>/i);
  if (!match) return null;
  return match[1].trim() || null;
}

/**
 * Extract favicon URL, resolving relative paths against the base URL.
 *
 * Checks for explicit link tags first, falls back to /favicon.ico.
 */
function extractFavicon(html: string, baseUrl: string): string | null {
  // Match <link rel="icon" href="..."> or <link rel="shortcut icon" href="...">
  // Also handles apple-touch-icon as a fallback
  const iconPatterns = [
    /<link[^>]+rel=["'](?:shortcut )?icon["'][^>]+href=["']([^"']+)["']/i,
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["'](?:shortcut )?icon["']/i,
    /<link[^>]+rel=["']apple-touch-icon["'][^>]+href=["']([^"']+)["']/i,
    /<link[^>]+href=["']([^"']+)["'][^>]+rel=["']apple-touch-icon["']/i,
  ];

  for (const pattern of iconPatterns) {
    const match = html.match(pattern);
    if (match) {
      return resolveUrl(match[1], baseUrl);
    }
  }

  // Fall back to /favicon.ico at the origin
  try {
    const url = new URL(baseUrl);
    return `${url.origin}/favicon.ico`;
  } catch {
    return null;
  }
}

/**
 * Resolve a potentially relative URL against a base URL.
 */
function resolveUrl(href: string, baseUrl: string): string | null {
  try {
    return new URL(href, baseUrl).href;
  } catch {
    return null;
  }
}

/**
 * Extract the hostname without www prefix for use as a fallback site name.
 */
function extractHostname(url: string): string | null {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/** Timeout for metadata fetch requests (10 seconds) */
const FETCH_TIMEOUT_MS = 10_000;

/**
 * Most of a response body read for its metadata. The tags sit in `<head>`, so
 * a page or a file bigger than this is cut off rather than read in full (or
 * until the timeout) just to find them.
 */
export const MAX_BODY_BYTES = 512 * 1024;

/**
 * A response body as text, read as a stream and stopped at `maxBytes`. The
 * rest is cancelled, so a 500 MB download ends here, not at the timeout.
 */
export async function readCappedText(
  response: Response,
  maxBytes = MAX_BODY_BYTES,
): Promise<string> {
  if (!response.body) return "";
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.subarray(0, maxBytes - total);
      chunks.push(chunk);
      total += chunk.byteLength;
    }
  } finally {
    // Best-effort: what we need is already read, and a failed cancel only
    // means the rest of the body was already gone.
    reader.cancel().catch(() => {});
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return new TextDecoder().decode(bytes);
}

// Matches a tweet permalink and captures its numeric id, e.g.
// x.com/user/status/123, twitter.com/i/web/status/123.
const TWEET_URL_RE =
  /^https?:\/\/(?:www\.)?(?:twitter|x)\.com\/(?:[^/?#]+|i\/(?:web\/)?)\/?status(?:es)?\/(\d+)/i;

function extractTweetId(url: string): string | null {
  return url.match(TWEET_URL_RE)?.[1] ?? null;
}

/**
 * Whether a URL points at a single post rather than a profile or listing page.
 * Callers use it to know that `description` holds the post's own text — the
 * thing worth reading — instead of a page blurb.
 */
export function isSocialPostUrl(url: string): boolean {
  return extractTweetId(url) !== null;
}

// X blocks the tweet text from the page HTML for bots, but its public
// syndication endpoint (the one embeds/react-tweet use) returns the tweet as
// JSON without auth. The token is a deterministic value derived from the id.
function syndicationToken(id: string): string {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, "");
}

/**
 * X appends a trailing t.co link for attached media; strip it so a media-only
 * post reads as no body rather than a bare shortlink.
 */
function stripTrailingMediaLinks(text: string): string {
  return text.replace(/(?:\s*https:\/\/t\.co\/\w+)+\s*$/i, "").trim();
}

interface TweetResult {
  text?: string;
  user?: { name?: string; screen_name?: string };
  photos?: { url?: string }[];
  mediaDetails?: { media_url_https?: string }[];
}

/**
 * Fetch tweet content (text, author, first image) from X's public syndication
 * endpoint. Returns null on any failure so the caller can fall back to the
 * normal HTML scrape.
 */
async function fetchTweetMetadata(id: string): Promise<UrlMetadata | null> {
  const endpoint = new URL("https://cdn.syndication.twimg.com/tweet-result");
  endpoint.searchParams.set("id", id);
  endpoint.searchParams.set("lang", "en");
  endpoint.searchParams.set("token", syndicationToken(id));

  let response: Response;
  try {
    response = await fetch(endpoint, {
      headers: { "User-Agent": "NylonBot/1.0" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;

  let data: TweetResult;
  try {
    data = JSON.parse(await readCappedText(response)) as TweetResult;
  } catch {
    return null;
  }

  // A tombstone (deleted/protected tweet) has no text — treat as a miss.
  if (!data?.text) return null;

  const name = data.user?.name?.trim() || null;
  const handle = data.user?.screen_name?.trim();
  // Match the "Name (@handle)" shape the web card parses author info from.
  const title = name && handle ? `${name} (@${handle})` : name;
  const image =
    data.photos?.find((p) => p.url)?.url ??
    data.mediaDetails?.find((m) => m.media_url_https)?.media_url_https ??
    null;

  const text = stripTrailingMediaLinks(data.text);

  return {
    title,
    description: text || null,
    siteName: "X",
    favicon: "https://abs.twimg.com/favicons/twitter.3.ico",
    image,
  };
}

interface FxTwitterResponse {
  code?: number;
  tweet?: {
    text?: string;
    author?: { name?: string; screen_name?: string };
    media?: {
      photos?: { url?: string }[];
      all?: { thumbnail_url?: string; url?: string; type?: string }[];
    };
    article?: { title?: string };
  };
}

/**
 * Fetch a post from FxTwitter's free public API, the second source when X's
 * syndication endpoint won't return it (an X Article, or a syndication miss).
 * It gets only the post's id, never anything about the user.
 *
 * Returns the same shape as `fetchTweetMetadata` — the post's text (or the
 * Article's title) as `description`, "Name (@handle)" as `title` — so
 * `titleFromUrlMetadata` needs nothing X-specific. Returns null on any failure
 * so the caller still falls back to the HTML scrape.
 */
async function fetchFxTwitterMetadata(id: string): Promise<UrlMetadata | null> {
  let response: Response;
  try {
    response = await fetch(`https://api.fxtwitter.com/status/${id}`, {
      headers: { "User-Agent": "NylonBot/1.0" },
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return null;
  }
  if (!response.ok) return null;

  let data: FxTwitterResponse;
  try {
    data = JSON.parse(await readCappedText(response)) as FxTwitterResponse;
  } catch {
    return null;
  }

  const tweet = data?.tweet;
  if (!tweet || (data.code !== undefined && data.code !== 200)) return null;

  const name = tweet.author?.name?.trim() || null;
  const handle = tweet.author?.screen_name?.trim();
  const title = name && handle ? `${name} (@${handle})` : name;

  // An Article's post text is usually just its link; its title is the words.
  const text =
    tweet.article?.title?.trim() || stripTrailingMediaLinks(tweet.text ?? "");

  // Nothing to name it by: as good as a miss.
  if (!text && !title) return null;

  const image =
    tweet.media?.photos?.find((p) => p.url)?.url ??
    tweet.media?.all?.find((m) => m.thumbnail_url)?.thumbnail_url ??
    null;

  return {
    title,
    description: text || null,
    siteName: "X",
    favicon: "https://abs.twimg.com/favicons/twitter.3.ico",
    image,
  };
}

/**
 * A metadata fetch and whether the page was reachable at all.
 *
 * `ok: false` means we never got a response to read — a network error, a
 * timeout, or a non-2xx status — as opposed to a page that loaded but carried
 * no usable tags. Only the former is worth showing the user as a failure (and
 * worth offering a retry for), so the distinction has to survive the call.
 */
export interface UrlMetadataResult {
  ok: boolean;
  metadata: UrlMetadata;
}

/**
 * Fetch and extract metadata from a URL, reporting whether the page was
 * reachable.
 *
 * Extracts Open Graph tags, Twitter Card tags, and standard meta tags.
 * Returns null values for any metadata that cannot be extracted.
 * Times out after 10 seconds to prevent hanging on slow/unresponsive servers.
 *
 * Store or show the outcome with `ok`: a URL row marked `fetched` with nothing
 * in it is indistinguishable from one that genuinely 404'd.
 */
export async function fetchUrlMetadataResult(
  url: string,
): Promise<UrlMetadataResult> {
  // Tweets don't expose their text to bots via HTML — pull it from X's
  // syndication endpoint first (the least likely to disappear), then
  // FxTwitter, falling back to the scrape below if both fail.
  const tweetId = extractTweetId(url);
  if (tweetId) {
    const tweet =
      (await fetchTweetMetadata(tweetId)) ??
      (await fetchFxTwitterMetadata(tweetId));
    if (tweet) return { ok: true, metadata: tweet };
  }

  let response: Response;
  try {
    response = await fetch(url, {
      headers: { "User-Agent": "NylonBot/1.0" },
      redirect: "follow",
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
    });
  } catch {
    return { ok: false, metadata: NULL_METADATA };
  }

  if (!response.ok) return { ok: false, metadata: NULL_METADATA };

  let html: string;
  try {
    html = await readCappedText(response);
  } catch {
    return { ok: false, metadata: NULL_METADATA };
  }

  // Prefer Open Graph, then Twitter Card, then standard meta/title
  const title =
    extractMeta(html, "og:title") ??
    extractMeta(html, "twitter:title") ??
    extractTitle(html);

  const description =
    extractMeta(html, "og:description") ??
    extractMeta(html, "twitter:description") ??
    extractMeta(html, "description");

  const siteName = extractMeta(html, "og:site_name") ?? extractHostname(url);

  const favicon = extractFavicon(html, url);

  const rawImage =
    extractMeta(html, "og:image") ??
    extractMeta(html, "twitter:image") ??
    extractMeta(html, "twitter:image:src");
  const image = rawImage ? (resolveUrl(rawImage, url) ?? rawImage) : null;

  return {
    ok: true,
    metadata: {
      title: decodeHtmlEntities(title),
      description: decodeHtmlEntities(description),
      siteName: decodeHtmlEntities(siteName),
      favicon,
      image,
    },
  };
}
