import { createFallbackFromUrl } from "@nylon-impossible/shared";
import { getSocialUrlInfo, parseSocialAuthor } from "@/lib/social-urls";
import type { SerializedTodoUrl } from "@/types/database";

export interface UrlDisplay {
  /** Display-ready title: fetched title for successful URLs, hostname otherwise. */
  displayTitle: string;
  /** Whether the URL is still being fetched, or failed to. */
  isPending: boolean;
  isFailed: boolean;
}

/** The title and fetch state a link card shows. */
export function getUrlDisplay(url: SerializedTodoUrl): UrlDisplay {
  const isPending = url.fetchStatus === "pending";
  const isFailed = url.fetchStatus === "failed";

  let hostname: string | null = null;
  try {
    const parsed = new URL(url.url);
    if (parsed.hostname) hostname = parsed.hostname;
  } catch {
    // Malformed URL — hostname stays null.
  }

  const displayTitle =
    isPending || isFailed
      ? (hostname ?? url.url)
      : (url.title ?? url.siteName ?? hostname ?? url.url);

  return { displayTitle, isPending, isFailed };
}

/**
 * A short placeholder title for a bare captured link: the shared
 * `createFallbackFromUrl`'s "Check {domain}", or the raw URL if it's
 * malformed and has no domain to name.
 */
export function placeholderTitleForUrl(url: string): string {
  return createFallbackFromUrl(url)?.title ?? url;
}

const EMBEDDED_URL_REGEX = /(\s*)([([]?)(https?:\/\/[^\s]+)/g;
const TRAILING_URL_PUNCTUATION = /[.,;:!?)\]]+$/;
const CLOSING_BRACKET: Record<string, string> = { "(": ")", "[": "]" };

/**
 * Strip any attached-link URL that appears verbatim inside a todo's title, so
 * the URL only ever shows once — in the preview card below — rather than
 * duplicated inline in the title text. A title with unrelated text and no
 * matching URL substring is returned unchanged.
 */
export function stripLinkedUrlsFromTitle(
  title: string,
  urls: SerializedTodoUrl[],
): string {
  if (urls.length === 0) return title;
  const known = new Set(urls.map((url) => url.url));
  const stripped = title.replace(
    EMBEDDED_URL_REGEX,
    (match, space: string, open: string, found: string) => {
      const trimmed = found.replace(TRAILING_URL_PUNCTUATION, "");
      const bare = known.has(found)
        ? found
        : known.has(trimmed)
          ? trimmed
          : null;
      if (!bare) return match;
      // Keep the punctuation that trailed the URL, but drop a bracket pair
      // that only wrapped it, so "(url)." leaves "." rather than "(".
      let tail = found.slice(bare.length);
      let lead = open;
      if (open && tail.startsWith(CLOSING_BRACKET[open])) {
        tail = tail.slice(1);
        lead = "";
      }
      // Punctuation that's left hugs the preceding word: "see (url)." → "see."
      if (!lead && /^[.,;:!?]/.test(tail)) return tail;
      return space + lead + tail;
    },
  );
  return stripped.replace(/\s+/g, " ").trim();
}

/**
 * Best human-readable title for a fetched URL — the author name for social
 * links (parsed from "Name (@handle) …" og:titles), otherwise the page title or
 * site name. Null when the URL hasn't been fetched or has no usable title.
 */
export function getFetchedPreviewTitle(url: SerializedTodoUrl): string | null {
  if (url.fetchStatus !== "fetched") return null;
  if (getSocialUrlInfo(url.url)) {
    const author = parseSocialAuthor(url.title);
    if (author) return author.name;
  }
  return url.title ?? url.siteName ?? null;
}
