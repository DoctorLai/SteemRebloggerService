'use strict';

/** Why a `comment` operation was not reblogged. */
const SkipReason = Object.freeze({
  INVALID: 'invalid-operation',
  NOT_ROOT_POST: 'not-root-post',
  OWN_POST: 'own-post',
  REPLY_PERMLINK: 'reply-permlink',
  MENTIONS_ACCOUNT: 'mentions-account',
  NO_MATCHING_TAG: 'no-matching-tag',
  NOT_WHITELISTED: 'not-whitelisted',
  BLACKLISTED_AUTHOR: 'blacklisted-author',
  BLACKLISTED_TAG: 'blacklisted-tag',
});

/**
 * Normalises a tag for comparison: trimmed, lower-case, without a leading `#`.
 *
 * @param {unknown} tag
 * @returns {string} the normalised tag, or `''` if `tag` is not a string.
 */
function normalizeTag(tag) {
  return typeof tag === 'string' ? tag.trim().replace(/^#/, '').toLowerCase() : '';
}

/**
 * Extracts the tags from a post's `json_metadata`.
 *
 * Accepts the raw JSON string or an already parsed object. Invalid JSON and
 * unexpected shapes yield an empty list instead of throwing, because
 * `json_metadata` is arbitrary user input.
 *
 * @param {unknown} jsonMetadata
 * @returns {string[]} unique, normalised tags.
 */
function extractTags(jsonMetadata) {
  let metadata = jsonMetadata;
  if (typeof metadata === 'string') {
    if (metadata.trim() === '') {
      return [];
    }
    try {
      metadata = JSON.parse(metadata);
    } catch {
      return [];
    }
  }
  if (metadata === null || typeof metadata !== 'object') {
    return [];
  }
  let { tags } = metadata;
  if (typeof tags === 'string') {
    tags = tags.split(/[\s,]+/);
  }
  if (!Array.isArray(tags)) {
    return [];
  }
  return [...new Set(tags.map(normalizeTag).filter((tag) => tag !== ''))];
}

/**
 * Returns all tags of a root post: its category (`parent_permlink`) followed
 * by the tags from its metadata.
 *
 * @param {{ parent_permlink?: string, json_metadata?: unknown }} post
 * @returns {string[]}
 */
function postTags(post) {
  const tags = extractTags(post.json_metadata);
  const category = normalizeTag(post.parent_permlink);
  return category !== '' && !tags.includes(category) ? [category, ...tags] : tags;
}

/**
 * @param {readonly string[]} values
 * @param {readonly string[]} candidates
 * @returns {string | undefined} the first entry of `values` contained in `candidates`.
 */
function findCommon(values, candidates) {
  return values.find((value) => candidates.includes(value));
}

/**
 * @typedef {object} Rules
 * @property {string} account the bot account.
 * @property {readonly string[]} tags a post must have at least one of these tags.
 * @property {readonly string[]} blacklist authors that are never reblogged.
 * @property {readonly string[]} blacklistTags posts with any of these tags are never reblogged.
 * @property {readonly string[]} [whitelist] when not empty, only these authors are reblogged.
 */

/**
 * @typedef {object} Decision
 * @property {boolean} reblog whether the post should be reblogged.
 * @property {string} [reason] a {@link SkipReason} when `reblog` is false.
 * @property {string[]} [tags] the post's tags (when they were evaluated).
 * @property {string} [tag] the blacklisted tag that matched.
 */

/**
 * Decides whether the payload of a `comment` operation should be reblogged.
 *
 * Only root posts by other authors qualify. Posts that mention the bot
 * account in their body are skipped, as are posts without a configured tag,
 * authors missing from a non-empty whitelist, blacklisted authors and posts
 * carrying a blacklisted tag.
 *
 * @param {Record<string, unknown> | null | undefined} post
 * @param {Rules} rules
 * @returns {Decision}
 */
function evaluatePost(post, rules) {
  if (!post || typeof post.author !== 'string' || typeof post.permlink !== 'string') {
    return { reblog: false, reason: SkipReason.INVALID };
  }
  if (post.parent_author !== '') {
    return { reblog: false, reason: SkipReason.NOT_ROOT_POST };
  }
  if (post.author === rules.account) {
    return { reblog: false, reason: SkipReason.OWN_POST };
  }
  if (post.permlink.startsWith('re-')) {
    return { reblog: false, reason: SkipReason.REPLY_PERMLINK };
  }
  if (typeof post.body === 'string' && post.body.includes(rules.account)) {
    return { reblog: false, reason: SkipReason.MENTIONS_ACCOUNT };
  }
  const tags = postTags(post);
  if (findCommon(tags, rules.tags) === undefined) {
    return { reblog: false, reason: SkipReason.NO_MATCHING_TAG, tags };
  }
  const { whitelist = [] } = rules;
  if (whitelist.length > 0 && !whitelist.includes(post.author)) {
    return { reblog: false, reason: SkipReason.NOT_WHITELISTED, tags };
  }
  if (rules.blacklist.includes(post.author)) {
    return { reblog: false, reason: SkipReason.BLACKLISTED_AUTHOR, tags };
  }
  const tag = findCommon(tags, rules.blacklistTags);
  if (tag !== undefined) {
    return { reblog: false, reason: SkipReason.BLACKLISTED_TAG, tags, tag };
  }
  return { reblog: true, tags };
}

/**
 * Decides whether the bot should reply to a post it has reblogged.
 * The bot never replies to itself or to replies, which prevents it from
 * commenting on its own comments in a loop.
 *
 * @param {{ author: string, permlink: string }} post
 * @param {{ account: string, comment: string, commentBlacklist: readonly string[] }} settings
 * @returns {boolean}
 */
function shouldComment(post, settings) {
  if (typeof settings.comment !== 'string' || settings.comment.trim() === '') {
    return false;
  }
  if (post.author === settings.account || post.permlink.startsWith('re-')) {
    return false;
  }
  return !settings.commentBlacklist.includes(post.author);
}

/**
 * Builds a unique permlink for one of the bot's comments from a timestamp,
 * e.g. `20181009t004108123z`.
 *
 * @param {Date} [date]
 * @returns {string}
 */
function commentPermlink(date = new Date()) {
  return date
    .toISOString()
    .replace(/[^a-zA-Z0-9]+/g, '')
    .toLowerCase();
}

const COMMENT_PLACEHOLDER = /\{(author|permlink|title)\}/g;

/**
 * Fills the placeholders `{author}`, `{permlink}` and `{title}` of a comment
 * template with the values of the post. Other text is left untouched.
 *
 * @param {string} template
 * @param {{ author: string, permlink: string, title?: unknown }} post
 * @returns {string}
 */
function renderComment(template, post) {
  const values = {
    author: post.author,
    permlink: post.permlink,
    title: typeof post.title === 'string' ? post.title : '',
  };
  return template.replace(COMMENT_PLACEHOLDER, (_match, name) => values[name]);
}

/**
 * Converts a raw Steem reputation (as returned by `get_accounts`) into the
 * familiar score shown by Steemit, where new accounts start at 25.
 *
 * @param {string | number} raw
 * @returns {number} the score, truncated to an integer; `NaN` for invalid input.
 */
function reputationScore(raw) {
  if (raw === null || raw === undefined || raw === '') {
    return Number.NaN;
  }
  const value = Number(raw);
  if (!Number.isFinite(value)) {
    return Number.NaN;
  }
  const magnitude = value === 0 ? 0 : Math.max(Math.log10(Math.abs(value)) - 9, 0);
  return Math.trunc((value < 0 ? -magnitude : magnitude) * 9 + 25);
}

module.exports = {
  SkipReason,
  commentPermlink,
  evaluatePost,
  extractTags,
  normalizeTag,
  postTags,
  renderComment,
  reputationScore,
  shouldComment,
};
