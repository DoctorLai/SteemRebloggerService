'use strict';

const assert = require('node:assert/strict');
const { MAX_PENDING_POSTS, RebloggerService } = require('../src/service');
const {
  FakeSteemClient,
  TEST_WIF,
  commentOp,
  createRecordingLogger,
  makeConfig,
  waitFor,
} = require('./helpers');

const NOW = Date.parse('2026-12-21T10:00:00.000Z');
const REPLY_PERMLINK = '20261221t100000000z';

function createService({ config = makeConfig(), client = new FakeSteemClient(), ...options } = {}) {
  const logger = createRecordingLogger();
  const service = new RebloggerService({
    config,
    client,
    logger,
    now: () => NOW,
    appName: 'test-app/1.0.0',
    streamOptions: { pollIntervalMs: 5, minRetryDelayMs: 1 },
    ...options,
  });
  return { service, client, logger };
}

function broadcastTypes(client) {
  return client.broadcasts.map((broadcast) => `${broadcast.type}:${broadcast.author}`);
}

describe('RebloggerService', () => {
  describe('processing a matching post', () => {
    it('reblogs, upvotes, comments and upvotes its comment, in that order', async () => {
      const { service, client } = createService({
        config: makeConfig({
          voting_percentage: 1000,
          comment: 'Resteemed by @bot',
          comment_voting_percentage: 200,
        }),
      });

      assert.equal(service.handleOperation(commentOp()), true);
      await service.idle();

      assert.deepEqual(client.broadcasts, [
        { type: 'reblog', wif: TEST_WIF, account: 'bot', author: 'alice', permlink: 'hello-world' },
        {
          type: 'vote',
          wif: TEST_WIF,
          voter: 'bot',
          author: 'alice',
          permlink: 'hello-world',
          weight: 1000,
        },
        {
          type: 'comment',
          wif: TEST_WIF,
          parentAuthor: 'alice',
          parentPermlink: 'hello-world',
          author: 'bot',
          permlink: REPLY_PERMLINK,
          body: 'Resteemed by @bot',
          jsonMetadata: { tags: ['coding'], app: 'test-app/1.0.0' },
        },
        {
          type: 'vote',
          wif: TEST_WIF,
          voter: 'bot',
          author: 'bot',
          permlink: REPLY_PERMLINK,
          weight: 200,
        },
      ]);
      assert.deepEqual(service.status().stats, {
        blocks: 0,
        matched: 1,
        skipped: 0,
        reblogs: 1,
        votes: 2,
        comments: 1,
        failures: 0,
      });
    });

    it('only reblogs when voting and commenting are disabled', async () => {
      const { service, client } = createService();
      service.handleOperation(commentOp());
      await service.idle();
      assert.deepEqual(broadcastTypes(client), ['reblog:alice']);
    });

    it('still comments when voting is disabled', async () => {
      const { service, client } = createService({ config: makeConfig({ comment: 'Hi!' }) });
      service.handleOperation(commentOp());
      await service.idle();
      assert.deepEqual(broadcastTypes(client), ['reblog:alice', 'comment:bot', 'vote:bot']);
    });

    it('does not upvote its comment when comment_voting_percentage is 0', async () => {
      const { service, client } = createService({
        config: makeConfig({ comment: 'Hi!', comment_voting_percentage: 0 }),
      });
      service.handleOperation(commentOp());
      await service.idle();
      assert.deepEqual(broadcastTypes(client), ['reblog:alice', 'comment:bot']);
    });

    it('does not comment on authors in the comment blacklist', async () => {
      const { service, client } = createService({
        config: makeConfig({
          voting_percentage: 100,
          comment: 'Hi!',
          comment_blacklist: ['alice'],
        }),
      });
      service.handleOperation(commentOp());
      await service.idle();
      assert.deepEqual(broadcastTypes(client), ['reblog:alice', 'vote:alice']);
    });

    it('handles each post only once', async () => {
      const { service, client, logger } = createService();
      assert.equal(service.handleOperation(commentOp()), true);
      assert.equal(service.handleOperation(commentOp({ body: '@@ -1 +1 @@ edited' })), false);
      await service.idle();
      assert.equal(client.broadcasts.length, 1);
      assert.ok(logger.messages('debug').includes('Ignoring @alice/hello-world: already handled'));
    });

    it('stops when the reblog fails', async () => {
      const client = new FakeSteemClient({
        failBroadcast: (type) =>
          type === 'reblog' ? new Error('missing posting authority') : undefined,
      });
      const { service, logger } = createService({
        client,
        config: makeConfig({ voting_percentage: 100, comment: 'Hi!' }),
      });
      service.handleOperation(commentOp());
      await service.idle();

      assert.deepEqual(broadcastTypes(client), ['reblog:alice']);
      assert.equal(service.status().stats.failures, 1);
      const [failure] = logger.entries.filter((entry) => entry.level === 'error');
      assert.equal(failure.message, 'Failed to reblog @alice/hello-world');
      assert.equal(failure.fields.err.message, 'missing posting authority');
    });

    it('still comments when the upvote fails', async () => {
      const client = new FakeSteemClient({
        failBroadcast: (type, args) =>
          type === 'vote' && args.author === 'alice' ? new Error('already voted') : undefined,
      });
      const { service } = createService({
        client,
        config: makeConfig({ voting_percentage: 100, comment: 'Hi!' }),
      });
      service.handleOperation(commentOp());
      await service.idle();

      assert.deepEqual(broadcastTypes(client), [
        'reblog:alice',
        'vote:alice',
        'comment:bot',
        'vote:bot',
      ]);
      assert.equal(service.status().stats.votes, 1);
      assert.equal(service.status().stats.failures, 1);
    });

    it('does not upvote its comment when commenting fails', async () => {
      const client = new FakeSteemClient({
        failBroadcast: (type) =>
          type === 'comment' ? new Error('You may only comment once every 3 seconds') : undefined,
      });
      const { service } = createService({ client, config: makeConfig({ comment: 'Hi!' }) });
      service.handleOperation(commentOp());
      await service.idle();
      assert.deepEqual(broadcastTypes(client), ['reblog:alice', 'comment:bot']);
    });

    it('only logs the actions in dry-run mode', async () => {
      const { service, client, logger } = createService({
        config: makeConfig({
          posting_key: '',
          dry_run: true,
          voting_percentage: 500,
          comment: 'Hi!',
        }),
      });
      service.handleOperation(commentOp());
      await service.idle();

      assert.deepEqual(client.broadcasts, []);
      assert.deepEqual(
        logger.messages('info').filter((message) => message.startsWith('[dry-run]')),
        [
          '[dry-run] Would reblog @alice/hello-world',
          '[dry-run] Would upvote @alice/hello-world (5%)',
          '[dry-run] Would comment on @alice/hello-world',
          `[dry-run] Would upvote own comment @bot/${REPLY_PERMLINK} (5%)`,
        ],
      );
    });

    it('spaces broadcasts by the configured interval', async () => {
      const startedAt = [];
      const client = new FakeSteemClient({
        failBroadcast: () => {
          startedAt.push(performance.now());
        },
      });
      const { service } = createService({
        client,
        now: Date.now,
        config: makeConfig({ interval: 0.03, voting_percentage: 100 }),
      });
      service.handleOperation(commentOp());
      await service.idle();

      assert.equal(startedAt.length, 2);
      assert.ok(startedAt[1] - startedAt[0] >= 25, `gap was ${startedAt[1] - startedAt[0]} ms`);
    });

    it('drops new posts when too many are in progress', () => {
      const client = new FakeSteemClient();
      client.reblog = () => new Promise(() => {});
      const { service, logger } = createService({ client });

      for (let i = 0; i < MAX_PENDING_POSTS; i += 1) {
        assert.equal(service.handleOperation(commentOp({ permlink: `post-${i}` })), true);
      }
      assert.equal(service.handleOperation(commentOp({ permlink: 'one-too-many' })), false);
      assert.equal(service.status().pendingPosts, MAX_PENDING_POSTS);
      assert.equal(service.status().stats.matched, MAX_PENDING_POSTS + 1);
      assert.equal(service.status().stats.skipped, 1);
      assert.ok(
        logger
          .messages('warn')
          .includes('Dropping @alice/one-too-many: too many posts in progress'),
      );
    });
  });

  describe('policies', () => {
    it('fills in comment placeholders', async () => {
      const { service, client } = createService({
        config: makeConfig({ comment: 'Thanks @{author}! "{title}" is now on our blog.' }),
      });
      service.handleOperation(commentOp());
      await service.idle();
      const comment = client.broadcasts.find((broadcast) => broadcast.type === 'comment');
      assert.equal(comment.body, 'Thanks @alice! "Hello world" is now on our blog.');
    });

    it('ignores authors missing from the whitelist, logging them at debug level only', async () => {
      const { service, client, logger } = createService({
        config: makeConfig({ whitelist: ['bob'] }),
      });
      assert.equal(service.handleOperation(commentOp()), false);
      assert.equal(service.handleOperation(commentOp({ author: 'bob' })), true);
      await service.idle();
      assert.deepEqual(broadcastTypes(client), ['reblog:bob']);
      assert.deepEqual(
        logger.entries
          .filter((entry) => entry.message.includes('@alice'))
          .map(({ level, message, fields }) => [level, message, fields.reason]),
        [['debug', 'Ignoring @alice/hello-world', 'not-whitelisted']],
      );
    });

    it('stops at the daily limit and resumes after 24 hours', async () => {
      let now = NOW;
      const { service, client, logger } = createService({
        now: () => now,
        config: makeConfig({ max_reblogs_per_day: 2 }),
      });

      for (const permlink of ['post-1', 'post-2', 'post-3']) {
        service.handleOperation(commentOp({ permlink }));
        await service.idle();
      }
      assert.deepEqual(
        client.broadcasts.map((broadcast) => broadcast.permlink),
        ['post-1', 'post-2'],
      );
      assert.ok(
        logger
          .messages('info')
          .includes('Skipping @alice/post-3: the daily limit has been reached'),
      );
      assert.equal(service.status().stats.matched, 3);
      assert.equal(service.status().stats.skipped, 1);
      assert.equal(service.status().reblogsLast24h, 2);

      now += 24 * 60 * 60 * 1000;
      assert.equal(service.status().reblogsLast24h, 0);
      assert.equal(service.handleOperation(commentOp({ permlink: 'post-4' })), true);
    });

    it('counts posts in progress against the daily limit', () => {
      const client = new FakeSteemClient();
      client.reblog = () => new Promise(() => {});
      const { service } = createService({ client, config: makeConfig({ max_reblogs_per_day: 1 }) });
      assert.equal(service.handleOperation(commentOp({ permlink: 'first' })), true);
      assert.equal(service.handleOperation(commentOp({ permlink: 'second' })), false);
    });

    it('does not count a reblogged post twice while its upvote is pending', async () => {
      const client = new FakeSteemClient();
      client.vote = () => new Promise(() => {});
      const { service } = createService({
        client,
        config: makeConfig({ max_reblogs_per_day: 2, voting_percentage: 100 }),
      });
      assert.equal(service.handleOperation(commentOp({ permlink: 'post-1' })), true);
      await waitFor(() => service.status().reblogsLast24h === 1);

      assert.equal(service.handleOperation(commentOp({ permlink: 'post-2' })), true);
      assert.equal(service.handleOperation(commentOp({ permlink: 'post-3' })), false);
      const { matched, skipped, reblogs } = service.status().stats;
      assert.deepEqual({ matched, skipped, reblogs }, { matched: 3, skipped: 1, reblogs: 1 });
    });

    it('only reblogs authors with the minimum reputation', async () => {
      const client = new FakeSteemClient();
      client.reputations.set('alice', '4930027121105782'); // 85
      client.reputations.set('bob', '40845997808'); // 39
      const { service, logger } = createService({
        client,
        config: makeConfig({ min_reputation: 40 }),
      });

      for (const author of ['alice', 'bob', 'carol']) {
        service.handleOperation(commentOp({ author }));
      }
      await service.idle();

      assert.deepEqual(broadcastTypes(client), ['reblog:alice']);
      assert.deepEqual(
        logger.entries
          .filter((entry) => entry.message.startsWith('Skipping'))
          .map(({ message, fields }) => [message, fields.reputation]),
        [
          ['Skipping @bob/hello-world: author reputation is below 40', 39],
          ['Skipping @carol/hello-world: author reputation is below 40', 'unknown'],
        ],
      );
      assert.equal(service.status().stats.skipped, 2);
    });

    it('skips the post when the reputation lookup fails', async () => {
      const client = new FakeSteemClient();
      client.accountsError = new Error('node unavailable');
      const { service, logger } = createService({
        client,
        config: makeConfig({ min_reputation: 25 }),
      });
      service.handleOperation(commentOp());
      await service.idle();

      assert.deepEqual(client.broadcasts, []);
      const { matched, skipped, failures } = service.status().stats;
      assert.deepEqual({ matched, skipped, failures }, { matched: 1, skipped: 1, failures: 1 });
      assert.deepEqual(logger.messages('error'), ['Failed to look up the reputation of @alice']);
    });

    it('checks the reputation in dry-run mode too', async () => {
      const client = new FakeSteemClient();
      client.reputations.set('alice', '40845997808'); // 39
      const { service, logger } = createService({
        client,
        config: makeConfig({ posting_key: '', dry_run: true, min_reputation: 50 }),
      });
      service.handleOperation(commentOp());
      await service.idle();
      assert.ok(
        logger
          .messages('info')
          .includes('Skipping @alice/hello-world: author reputation is below 50'),
      );
    });
  });

  describe('ignoring operations', () => {
    it('ignores anything that is not a comment operation', () => {
      const { service, client } = createService();
      for (const operation of [null, 'comment', [], ['vote', { author: 'alice' }], ['comment']]) {
        assert.equal(service.handleOperation(operation), false);
      }
      assert.deepEqual(client.broadcasts, []);
    });

    it('logs posts skipped because of a blacklist', () => {
      const { service, logger } = createService({
        config: makeConfig({ blacklist: ['alice'], blacklist_tags: ['javascript'] }),
      });
      service.handleOperation(commentOp());
      service.handleOperation(commentOp({ author: 'bob' }));
      assert.deepEqual(
        logger.entries.map(({ message, fields }) => [message, fields.reason, fields.tag]),
        [
          ['Skipping @alice/hello-world', 'blacklisted-author', undefined],
          ['Skipping @bob/hello-world', 'blacklisted-tag', 'javascript'],
        ],
      );
    });

    it('logs why other root posts are ignored at debug level, but not replies', () => {
      const { service, logger } = createService();
      assert.equal(
        service.handleOperation(commentOp({ parent_permlink: 'cooking', json_metadata: '{}' })),
        false,
      );
      assert.equal(service.handleOperation(commentOp({ parent_author: 'bob' })), false);
      assert.equal(service.handleOperation(['comment', {}]), false);
      assert.deepEqual(
        logger.entries.map(({ level, message, fields }) => [level, message, fields.reason]),
        [['debug', 'Ignoring @alice/hello-world', 'no-matching-tag']],
      );
    });
  });

  describe('streaming', () => {
    it('processes new blocks and reports its status', async () => {
      const client = new FakeSteemClient({ head: 100, operations: { 100: [commentOp()] } });
      const { service } = createService({ client });

      assert.equal(service.status().status, 'stopped');
      service.start();
      service.start();
      await waitFor(() => client.broadcasts.length === 1);

      const status = service.status();
      assert.equal(status.status, 'ok');
      assert.equal(status.healthy, true);
      assert.equal(status.account, 'bot');
      assert.equal(status.rpcNode, 'https://node-a.example');
      assert.deepEqual(status.lastBlock, { number: 100, processedAt: new Date(NOW).toISOString() });
      assert.equal(status.startedAt, new Date(NOW).toISOString());
      assert.equal(status.app, 'test-app/1.0.0');
      assert.equal(status.reblogsLast24h, 1);

      await service.stop();
      assert.equal(service.running, false);
      assert.equal(service.status().status, 'stopped');
      assert.equal(service.status().healthy, false);
    });

    it('switches RPC node when a request fails', async () => {
      const client = new FakeSteemClient();
      client.propertyErrors.push(new Error('ECONNRESET'));
      const { service, logger } = createService({ client });

      service.start();
      await waitFor(() => client.requestedBlocks.length > 0);
      await service.stop();

      assert.equal(client.failovers, 1);
      const warning = logger.entries.find((entry) => entry.level === 'warn');
      assert.equal(warning.message, 'RPC request to https://node-a.example failed');
      assert.equal(warning.fields.err.message, 'ECONNRESET');
    });

    it('reports itself as stalled when no block arrives for too long', async () => {
      let now = NOW;
      const client = new FakeSteemClient({ head: 100 });
      const { service } = createService({
        client,
        now: () => now,
        staleAfterMs: 1_000,
        streamOptions: { startBlock: 200, pollIntervalMs: 5 },
      });

      service.start();
      assert.equal(service.status().healthy, true);
      now += 1_001;
      assert.equal(service.status().status, 'stalled');
      assert.equal(service.status().healthy, false);
      assert.equal(service.status().uptimeSeconds, 1);
      await service.stop();
    });

    it('waits for posts in progress when stopping', async () => {
      const client = new FakeSteemClient();
      let finishReblog;
      client.reblog = () => new Promise((resolve) => (finishReblog = resolve));
      const { service, logger } = createService({ client });

      service.start();
      service.handleOperation(commentOp());
      const stopping = service.stop();
      await waitFor(() => logger.messages('info').includes('Waiting for 1 post(s) in progress'));
      finishReblog();
      await stopping;

      assert.equal(service.status().stats.reblogs, 1);
    });

    it('gives up waiting after the shutdown timeout', async () => {
      const client = new FakeSteemClient();
      client.reblog = () => new Promise(() => {});
      const { service, logger } = createService({ client });

      service.start();
      service.handleOperation(commentOp());
      await service.stop({ timeoutMs: 10 });
      await service.stop();

      assert.ok(logger.messages('warn').includes('Stopped with 1 post(s) still in progress'));
    });
  });
});
