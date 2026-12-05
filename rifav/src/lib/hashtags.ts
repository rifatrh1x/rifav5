/**
 * Hashtag helpers (round 8). Tags are parsed from post text with the same
 * pattern RichText uses to linkify them, so a tag that renders as a link
 * is exactly the tag the Trending/Tag pages aggregate. Aggregation is
 * client-side over recent public posts — no hashtags table needed at
 * this scale.
 */
export const HASHTAG_PATTERN = /#[\p{L}\p{N}_]+/gu

/** Lower-cased tag names (without '#') found in a post's text. */
export function extractHashtags(content: string): string[] {
  const matches = content.match(HASHTAG_PATTERN) ?? []
  return [...new Set(matches.map((t) => t.slice(1).toLowerCase()))]
}

/** True when the text contains exactly this hashtag (not a longer tag
 *  that merely starts with it). */
export function hasHashtag(content: string, tag: string): boolean {
  return extractHashtags(content).includes(tag.toLowerCase())
}
