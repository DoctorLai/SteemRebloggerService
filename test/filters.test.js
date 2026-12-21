'use strict';

const assert = require('node:assert/strict');
const {
  SkipReason,
  commentPermlink,
  evaluatePost,
  extractTags,
  postTags,
  renderComment,
  reputationScore,
  shouldComment,
} = require('../src/filters');
const { commentOp } = require('./helpers');

const RULES = Object.freeze({
  account: 'bot',
  tags: ['coding', 'programming'],
  blacklist: ['spammer'],
  blacklistTags: ['test', 'nsfw'],
});

function post(overrides = {}) {
  return commentOp(overrides)[1];
}

describe('extractTags', () => {
  it('reads tags from a JSON string', () => {
    assert.deepEqual(extractTags('{"tags":["coding","javascript"]}'), ['coding', 'javascript']);
  });

  it('accepts an already parsed object', () => {
    assert.deepEqual(extractTags({ tags: ['coding'] }), ['coding']);
  });

  it('normalises case, whitespace and leading "#", dropping duplicates', () => {
    assert.deepEqual(extractTags({ tags: [' Coding', '#coding', 'JavaScript', ''] }), [
      'coding',
      'javascript',
    ]);
  });

  it('splits tags given as a single string', () => {
    assert.deepEqual(extractTags({ tags: 'coding  javascript,steem' }), [
      'coding',
      'javascript',
      'steem',
    ]);
  });

  it('ignores non-string entries', () => {
    assert.deepEqual(extractTags({ tags: ['coding', 42, null, { tag: 'x' }] }), ['coding']);
  });

  it('returns an empty list for malformed or missing metadata', () => {
    for (const metadata of [
      undefined,
      null,
      '',
      '   ',
      '{not json',
      '"just a string"',
      '42',
      'null',
      '{}',
      '{"tags":{"0":"coding"}}',
    ]) {
      assert.deepEqual(extractTags(metadata), [], `metadata: ${metadata}`);
    }
  });
});

describe('postTags', () => {
  it('prepends the category when it is not among the metadata tags', () => {
    assert.deepEqual(
      postTags({ parent_permlink: 'Programming', json_metadata: '{"tags":["x"]}' }),
      ['programming', 'x'],
    );
  });

  it('does not duplicate the category', () => {
    assert.deepEqual(postTags({ parent_permlink: 'x', json_metadata: '{"tags":["x","y"]}' }), [
      'x',
      'y',
    ]);
  });
});

describe('evaluatePost', () => {
  it('approves a root post by another author with a matching tag', () => {
    assert.deepEqual(evaluatePost(post(), RULES), {
      reblog: true,
      tags: ['coding', 'javascript'],
    });
  });

  it('matches on the category even when the metadata has no tags', () => {
    const decision = evaluatePost(
      post({ parent_permlink: 'programming', json_metadata: '' }),
      RULES,
    );
    assert.equal(decision.reblog, true);
  });

  const skipped = [
    ['a missing payload', null, SkipReason.INVALID],
    ['a payload without author', post({ author: undefined }), SkipReason.INVALID],
    ['a reply', post({ parent_author: 'carol' }), SkipReason.NOT_ROOT_POST],
    ['a post by the bot itself', post({ author: 'bot' }), SkipReason.OWN_POST],
    ['a "re-" permlink', post({ permlink: 're-alice-hello' }), SkipReason.REPLY_PERMLINK],
    [
      'a body mentioning the bot',
      post({ body: 'Please resteem @bot!' }),
      SkipReason.MENTIONS_ACCOUNT,
    ],
    [
      'a post without a matching tag',
      post({ parent_permlink: 'life', json_metadata: '{"tags":["travel"]}' }),
      SkipReason.NO_MATCHING_TAG,
    ],
    ['a blacklisted author', post({ author: 'spammer' }), SkipReason.BLACKLISTED_AUTHOR],
    [
      'a post with a blacklisted tag',
      post({ json_metadata: '{"tags":["coding","test"]}' }),
      SkipReason.BLACKLISTED_TAG,
    ],
  ];
  for (const [description, payload, reason] of skipped) {
    it(`skips ${description}`, () => {
      const decision = evaluatePost(payload, RULES);
      assert.equal(decision.reblog, false);
      assert.equal(decision.reason, reason);
    });
  }

  it('reports which blacklisted tag matched', () => {
    const decision = evaluatePost(post({ json_metadata: '{"tags":["coding","nsfw"]}' }), RULES);
    assert.equal(decision.tag, 'nsfw');
  });

  it('does not throw on malformed metadata', () => {
    const decision = evaluatePost(post({ parent_permlink: 'life', json_metadata: '{oops' }), RULES);
    assert.equal(decision.reason, SkipReason.NO_MATCHING_TAG);
  });

  it('only accepts whitelisted authors when a whitelist is set', () => {
    const rules = { ...RULES, whitelist: ['alice', 'spammer'] };
    assert.equal(evaluatePost(post(), rules).reblog, true);
    assert.equal(evaluatePost(post({ author: 'bob' }), rules).reason, SkipReason.NOT_WHITELISTED);
    assert.equal(
      evaluatePost(post({ author: 'spammer' }), rules).reason,
      SkipReason.BLACKLISTED_AUTHOR,
      'the blacklist still applies to whitelisted authors',
    );
  });

  it('treats an empty whitelist as no restriction', () => {
    assert.equal(evaluatePost(post({ author: 'bob' }), { ...RULES, whitelist: [] }).reblog, true);
  });
});

describe('shouldComment', () => {
  const settings = { account: 'bot', comment: 'Resteemed!', commentBlacklist: ['grumpy'] };

  it('comments on posts by other authors', () => {
    assert.equal(shouldComment({ author: 'alice', permlink: 'hello' }, settings), true);
  });

  it('is disabled by an empty or blank comment', () => {
    for (const comment of ['', '   ']) {
      assert.equal(
        shouldComment({ author: 'alice', permlink: 'hello' }, { ...settings, comment }),
        false,
      );
    }
  });

  it('never comments on the bot itself, on replies or on blacklisted authors', () => {
    assert.equal(shouldComment({ author: 'bot', permlink: 'hello' }, settings), false);
    assert.equal(shouldComment({ author: 'alice', permlink: 're-hello' }, settings), false);
    assert.equal(shouldComment({ author: 'grumpy', permlink: 'hello' }, settings), false);
  });
});

describe('commentPermlink', () => {
  it('derives a lower-case alphanumeric permlink from the timestamp', () => {
    assert.equal(commentPermlink(new Date('2018-10-09T00:41:08.123Z')), '20181009t004108123z');
  });
});

describe('renderComment', () => {
  const target = { author: 'alice', permlink: 'hello-world', title: 'Hello {author}' };

  it('fills in the author, permlink and title placeholders', () => {
    assert.equal(
      renderComment('Thanks @{author}! "{title}" ({permlink}) was resteemed by @{author}.', target),
      'Thanks @alice! "Hello {author}" (hello-world) was resteemed by @alice.',
    );
  });

  it('leaves unknown placeholders and plain text untouched', () => {
    assert.equal(renderComment('Hi {name}, nice post!', target), 'Hi {name}, nice post!');
  });

  it('uses an empty title when the post has none', () => {
    assert.equal(renderComment('[{title}]', { author: 'a', permlink: 'p' }), '[]');
  });
});

describe('reputationScore', () => {
  it('converts raw reputations to the familiar scores', () => {
    assert.equal(reputationScore(0), 25, 'new accounts start at 25');
    assert.equal(reputationScore('0'), 25);
    assert.equal(reputationScore('1000000000'), 25);
    assert.equal(reputationScore('40845997808'), 39);
    assert.equal(reputationScore('4930027121105782'), 85);
    assert.equal(reputationScore(-1_000_000_000_000), -2);
  });

  it('returns NaN for missing or invalid values', () => {
    for (const raw of [undefined, null, '', 'abc', Number.POSITIVE_INFINITY]) {
      assert.ok(Number.isNaN(reputationScore(raw)), String(raw));
    }
  });
});
