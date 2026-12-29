/**
 * URL handling utilities for smart todo creation
 */

import {
  normalizeHttpUrl,
  URL_TRAILING_PUNCTUATION as TRAILING_PUNCT,
  TEXT_URL_REGEX as URL_REGEX,
} from "@nylon-impossible/shared";
import { isSocialPostUrl, type UrlMetadata } from "./url-metadata";

/**
 * Extract and validate all URLs from a text string.
 * Returns unique, validated URLs in order of appearance.
 */
export function extractUrlsFromText(text: string): string[] {
  const rawMatches = text.match(URL_REGEX) ?? [];
  const seen = new Set<string>();
  const urls: string[] = [];
  for (const match of rawMatches) {
    const cleaned = normalizeHttpUrl(match);
    if (cleaned && !seen.has(cleaned)) {
      seen.add(cleaned);
      urls.push(cleaned);
    }
  }
  return urls;
}

/**
 * Clean a URL string by stripping trailing punctuation.
 * Returns the cleaned URL or the original if cleaning fails.
 */
export function cleanUrlString(urlString: string): string {
  return urlString.replace(TRAILING_PUNCT, "");
}

/**
 * Extract the domain from a URL string.
 * Strips www. prefix and returns just the hostname.
 * Returns null if the URL is invalid.
 */
export function extractDomain(urlString: string): string | null {
  if (!urlString || typeof urlString !== "string") {
    return null;
  }

  try {
    const url = new URL(cleanUrlString(urlString));
    // Only allow http/https
    if (url.protocol !== "http:" && url.protocol !== "https:") {
      return null;
    }
    // Strip www. prefix
    return url.hostname.replace(/^www\./, "");
  } catch {
    return null;
  }
}

/**
 * Truncate a title to fit within the specified character limit.
 * Uses grapheme-aware truncation to avoid splitting emoji/surrogate pairs.
 * Attempts to truncate at word boundaries when possible.
 * Adds "..." suffix if truncated.
 */
export function truncateTitle(title: string, maxLength = 500): string {
  if (title.length <= maxLength) {
    return title;
  }

  // Reserve space for ellipsis
  const targetLength = maxLength - 3;

  // Use Array.from to handle surrogate pairs correctly
  // This splits by code points, not UTF-16 code units
  const codePoints = Array.from(title);

  if (codePoints.length <= maxLength) {
    // String length in code units exceeds limit but code points don't
    // This shouldn't happen often, but handle it safely
    return title;
  }

  // Truncate by code points
  const truncatedCodePoints = codePoints.slice(0, targetLength);
  const truncated = truncatedCodePoints.join("");

  // Try to find a word boundary to truncate at
  const lastSpace = truncated.lastIndexOf(" ");

  // If there's a space in the last 20% of the string, truncate there
  // Otherwise just hard truncate (handles very long words/URLs)
  if (lastSpace > truncated.length * 0.8) {
    return `${truncated.slice(0, lastSpace)}...`;
  }

  return `${truncated}...`;
}

/**
 * Longest a title derived from link metadata gets. Comfortably longer than a
 * glance needs, short enough that a tweet or a verbose page title doesn't take
 * over the row.
 */
const DERIVED_TITLE_MAX = 140;

/** Collapse whitespace/newlines into single spaces; null for nothing usable. */
function collapseWhitespace(text: string | null | undefined): string | null {
  const collapsed = text?.replace(/\s+/g, " ").trim();
  return collapsed ? collapsed : null;
}

/** Trim a derived title to `DERIVED_TITLE_MAX`, preferring a word boundary. */
function shortenDerivedTitle(text: string): string {
  if (text.length <= DERIVED_TITLE_MAX) return text;
  const cut = text.slice(0, DERIVED_TITLE_MAX - 1);
  const lastSpace = cut.lastIndexOf(" ");
  const kept = lastSpace > cut.length * 0.6 ? cut.slice(0, lastSpace) : cut;
  return `${kept.replace(TRAILING_PUNCT, "")}…`;
}

/** `https://example.com/` and `https://example.com` are the same link here. */
function withoutTrailingSlash(url: string): string {
  return url.endsWith("/") ? url.slice(0, -1) : url;
}

/**
 * Whether `title` is one of the placeholders we generate for a captured link —
 * the raw URL, or `createFallbackFromUrl`'s "Check {domain}"
 * (`@nylon-impossible/shared`).
 *
 * This is the guard on rewriting a title from fetched metadata: a placeholder
 * is ours to replace, anything the user typed is not.
 */
export function isPlaceholderTitle(title: string, url: string): boolean {
  const trimmed = title.trim();
  if (!trimmed) return true;
  if (
    withoutTrailingSlash(trimmed) ===
    withoutTrailingSlash(cleanUrlString(url).trim())
  ) {
    return true;
  }
  const domain = extractDomain(url);
  return domain !== null && trimmed === `Check ${domain}`;
}

/**
 * Whether `text` only names the site the link is on: its `siteName`, its
 * domain ("x.com"), or its domain without the last part ("x"), trimmed and
 * ignoring case. X's HTML comes back titled just "X", and its row already
 * shows "x.com", so a title like that says nothing the placeholder doesn't.
 * The bare-domain check matters because such a page may carry no
 * `og:site_name` to compare against.
 */
function namesOnlyTheSite(
  text: string,
  url: string,
  siteName: string | null,
): boolean {
  const candidate = text.trim().toLowerCase();
  const names = new Set<string>();
  const site = collapseWhitespace(siteName)?.toLowerCase();
  if (site) names.add(site);
  const domain = extractDomain(url)?.toLowerCase();
  if (domain) {
    names.add(domain);
    const lastDot = domain.lastIndexOf(".");
    if (lastDot > 0) names.add(domain.slice(0, lastDot));
  }
  return names.has(candidate);
}

/**
 * A human title for a captured link, from the metadata we fetched for it.
 *
 * For a post (a tweet), the post's own text is what says what the link is —
 * the author is already shown on the preview card, so repeating it in the title
 * would just spend the row twice. Everywhere else the page title is the answer.
 * Returns null when the metadata has nothing better than the placeholder,
 * leaving "Check {domain}" in place rather than replacing it with noise — a
 * title that only names the site ("X" for an x.com link) included.
 */
export function titleFromUrlMetadata(
  url: string,
  metadata: Pick<UrlMetadata, "title" | "description" | "siteName">,
): string | null {
  const siteName = metadata.siteName;
  function meaningful(text: string | null | undefined): string | null {
    const collapsed = collapseWhitespace(text);
    if (!collapsed || namesOnlyTheSite(collapsed, url, siteName)) return null;
    return collapsed;
  }

  if (isSocialPostUrl(url)) {
    // A media-only post has no text; its author line ("Name (@handle)") is the
    // next best thing.
    const text = meaningful(metadata.description) ?? meaningful(metadata.title);
    return text ? shortenDerivedTitle(text) : null;
  }

  const pageTitle = meaningful(metadata.title);
  if (pageTitle) return shortenDerivedTitle(pageTitle);

  // A site that names itself something other than its own domain still beats
  // "Check example.com"; one that doesn't adds nothing. (Compared without
  // `siteName` itself, which it would always match.)
  const ownName = collapseWhitespace(siteName);
  if (ownName && !namesOnlyTheSite(ownName, url, null)) {
    return shortenDerivedTitle(ownName);
  }
  return null;
}
