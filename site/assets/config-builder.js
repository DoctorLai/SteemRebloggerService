'use strict';

// Turns the values of the configuration generator form into a config.json.
// Shared by the browser (window.SteemRebloggerConfigBuilder) and the tests
// (module.exports), which check the output against the service's validation.
(function expose(root, build) {
  const api = build();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.SteemRebloggerConfigBuilder = api;
  }
})(globalThis, () => {
  /** Keep in sync with config.example.json (a test checks it). */
  const DEFAULT_RPC_NODES = Object.freeze([
    'https://api.steemit.com',
    'https://api.justyy.com',
    'https://api.steemyy.com',
    'https://api.moecki.online',
    'https://api.steememory.com',
    'https://api.steem.fans',
    'https://cn.steems.top',
    'https://api.campingclub.me',
    'https://steemapi.boylikegirl.club',
  ]);

  const ACCOUNT_SEGMENT = /^[a-z][a-z0-9-]*[a-z0-9]$/;
  const MAX_DAILY_LIMIT = 10_000;

  function unique(values) {
    return [...new Set(values)];
  }

  function splitList(value) {
    return String(value ?? '')
      .split(/[\s,]+/)
      .filter((item) => item !== '');
  }

  function normalizeAccount(name) {
    return name.replace(/^@/, '').toLowerCase();
  }

  function normalizeTag(tag) {
    return tag.replace(/^#/, '').toLowerCase();
  }

  // Like the service, ignores entries that are empty once normalised, such as `#`.
  function tagList(value) {
    return unique(
      splitList(value)
        .map(normalizeTag)
        .filter((tag) => tag !== ''),
    );
  }

  /** Same rules as the service (see isValidAccountName in src/config.js). */
  function isValidAccountName(name) {
    return (
      name.length >= 3 &&
      name.length <= 16 &&
      name
        .split('.')
        .every(
          (segment) =>
            segment.length >= 3 && ACCOUNT_SEGMENT.test(segment) && !segment.includes('--'),
        )
    );
  }

  function parseNumber(value, { min, max, integer }) {
    const text = String(value ?? '').trim();
    const number = text === '' ? 0 : Number(text);
    const valid =
      Number.isFinite(number) &&
      number >= min &&
      number <= max &&
      (!integer || Number.isInteger(number));
    return valid ? number : null;
  }

  /**
   * @param {object} form raw form values (strings, and a boolean for `dryRun`).
   * @returns {{ config: Record<string, unknown>, errors: string[] }} the
   *   configuration and the names of the invalid form fields.
   */
  function buildConfig(form) {
    const errors = [];
    const fail = (field) => errors.push(field);

    const account = normalizeAccount(String(form.account ?? '').trim());
    if (!isValidAccountName(account)) {
      fail('account');
    }
    const tags = tagList(form.tags);
    if (tags.length === 0) {
      fail('tags');
    }
    const accounts = (field) => {
      const list = unique(splitList(form[field]).map(normalizeAccount));
      if (!list.every(isValidAccountName)) {
        fail(field);
      }
      return list;
    };
    const blacklist = accounts('blacklist');
    const whitelist = accounts('whitelist');
    const votePercent = parseNumber(form.votePercent, { min: 0, max: 100, integer: false });
    if (votePercent === null) {
      fail('votePercent');
    }
    const minReputation = parseNumber(form.minReputation, { min: 0, max: 100, integer: true });
    if (minReputation === null) {
      fail('minReputation');
    }
    const maxReblogsPerDay = parseNumber(form.maxReblogsPerDay, {
      min: 0,
      max: MAX_DAILY_LIMIT,
      integer: true,
    });
    if (maxReblogsPerDay === null) {
      fail('maxReblogsPerDay');
    }

    const config = {
      account,
      tags,
      blacklist_tags: tagList(form.blacklistTags),
      blacklist,
      whitelist,
      min_reputation: minReputation ?? 0,
      max_reblogs_per_day: maxReblogsPerDay ?? 0,
      voting_percentage: Math.round((votePercent ?? 0) * 100),
      comment: String(form.comment ?? '').trim(),
      comment_voting_percentage: 500,
      dry_run: Boolean(form.dryRun),
      rpc_nodes: [...DEFAULT_RPC_NODES],
    };
    return { config, errors };
  }

  /** @returns {string} the configuration as pretty-printed JSON. */
  function formatConfig(config) {
    return `${JSON.stringify(config, null, 2)}\n`;
  }

  return { DEFAULT_RPC_NODES, buildConfig, formatConfig, isValidAccountName };
});
