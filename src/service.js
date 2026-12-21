'use strict';

const { BlockStream } = require('./block-stream');
const { SkipReason, commentPermlink, evaluatePost, shouldComment } = require('./filters');
const { silentLogger } = require('./logger');
const { Throttle } = require('./throttle');
const { BoundedSet, settlesWithin } = require('./utils');

/** How many recently handled posts are remembered to avoid duplicates (e.g. on edits). */
const SEEN_POSTS_CAPACITY = 10_000;
/** Matching posts beyond this backlog are dropped instead of queued without bound. */
const MAX_PENDING_POSTS = 100;
/** The service reports itself unhealthy when no block was processed for this long. */
const DEFAULT_STALE_AFTER_MS = 120_000;
const DEFAULT_SHUTDOWN_TIMEOUT_MS = 8_000;
const DEFAULT_APP_NAME = 'steem-reblogger-service';

const LOGGED_SKIP_REASONS = new Set([SkipReason.BLACKLISTED_AUTHOR, SkipReason.BLACKLISTED_TAG]);

/**
 * @typedef {object} Stats
 * @property {number} blocks blocks processed.
 * @property {number} matched posts that matched the rules.
 * @property {number} reblogs successful reblogs.
 * @property {number} votes successful votes (on posts and on the bot's own comments).
 * @property {number} comments successful comments.
 * @property {number} failures failed broadcasts.
 */

/**
 * Watches the blockchain and reblogs, upvotes and comments on posts that
 * match the configured rules.
 *
 * For every matching post the service broadcasts, in order: a reblog, an
 * upvote (when `voteWeight` > 0) and a comment (when `comment` is set),
 * followed by an upvote of that comment (when `commentVoteWeight` > 0).
 * Nothing else happens for a post whose reblog fails. All broadcasts share
 * one throttle that keeps `intervalSeconds` between transactions.
 */
class RebloggerService {
  #config;
  #client;
  #logger;
  #now;
  #appName;
  #staleAfterMs;
  #throttle;
  #stream;
  #seen = new BoundedSet(SEEN_POSTS_CAPACITY);
  #inFlight = new Set();
  #running = false;
  #startedAt = null;
  #lastBlock = null;
  /** @type {Stats} */
  #stats = { blocks: 0, matched: 0, reblogs: 0, votes: 0, comments: 0, failures: 0 };

  /**
   * @param {object} options
   * @param {import('./config').Config} options.config
   * @param {import('./steem-client').SteemClient} options.client
   * @param {import('./logger').Logger} [options.logger]
   * @param {() => number} [options.now] injectable clock.
   * @param {string} [options.appName] reported as `app` in the metadata of comments.
   * @param {number} [options.staleAfterMs] see {@link RebloggerService#status}.
   * @param {object} [options.streamOptions] extra options for the {@link BlockStream}.
   */
  constructor({
    config,
    client,
    logger = silentLogger,
    now = Date.now,
    appName = DEFAULT_APP_NAME,
    staleAfterMs = DEFAULT_STALE_AFTER_MS,
    streamOptions = {},
  }) {
    this.#config = config;
    this.#client = client;
    this.#logger = logger;
    this.#now = now;
    this.#appName = appName;
    this.#staleAfterMs = staleAfterMs;
    this.#throttle = new Throttle({ intervalMs: config.intervalSeconds * 1000, now });
    this.#stream = new BlockStream({
      client,
      logger,
      onOperation: (operation) => this.handleOperation(operation),
      onBlock: (blockNum) => this.#recordBlock(blockNum),
      onError: (err, info) => this.#handleStreamError(err, info),
      ...streamOptions,
    });
  }

  get running() {
    return this.#running;
  }

  /** Starts listening to the blockchain. */
  start() {
    if (this.#running) {
      return;
    }
    this.#running = true;
    this.#startedAt = this.#now();
    const { account, tags, dryRun } = this.#config;
    this.#logger.info(`Listening to the Steem blockchain as @${account}`, {
      tags: tags.join(','),
      node: this.#client.currentNode,
    });
    if (dryRun) {
      this.#logger.warn('Dry-run mode is enabled: no transactions will be broadcast');
    }
    this.#stream.start();
  }

  /**
   * Stops listening, then waits (at most `timeoutMs`) for posts that are
   * still being processed.
   *
   * @param {{ timeoutMs?: number }} [options]
   */
  async stop({ timeoutMs = DEFAULT_SHUTDOWN_TIMEOUT_MS } = {}) {
    if (!this.#running) {
      return;
    }
    this.#running = false;
    await this.#stream.stop();
    if (this.#inFlight.size > 0) {
      this.#logger.info(`Waiting for ${this.#inFlight.size} post(s) in progress`);
      if (!(await settlesWithin(this.idle(), timeoutMs))) {
        this.#logger.warn(`Stopped with ${this.#inFlight.size} post(s) still in progress`);
      }
    }
  }

  /** Resolves once no post is being processed. */
  async idle() {
    while (this.#inFlight.size > 0) {
      await Promise.allSettled([...this.#inFlight]);
    }
  }

  /**
   * Handles one blockchain operation. A matching post is processed in the
   * background; use {@link RebloggerService#idle} to wait for it.
   *
   * @param {unknown} operation a `[type, payload]` tuple.
   * @returns {boolean} whether a post was queued.
   */
  handleOperation(operation) {
    if (!Array.isArray(operation) || operation[0] !== 'comment') {
      return false;
    }
    const post = operation[1];
    const decision = evaluatePost(post, this.#config);
    if (!decision.reblog) {
      if (LOGGED_SKIP_REASONS.has(decision.reason)) {
        this.#logger.info(`Skipping ${postRef(post)}`, {
          reason: decision.reason,
          tag: decision.tag,
        });
      }
      return false;
    }

    const ref = postRef(post);
    if (this.#seen.has(ref)) {
      this.#logger.debug(`Ignoring ${ref}: already handled`);
      return false;
    }
    this.#seen.add(ref);
    if (this.#inFlight.size >= MAX_PENDING_POSTS) {
      this.#logger.warn(`Dropping ${ref}: too many posts in progress`, {
        pending: this.#inFlight.size,
      });
      return false;
    }

    this.#stats.matched += 1;
    this.#logger.info(`Found matching post ${ref}`, { tags: decision.tags.join(',') });
    const task = this.#processPost(post)
      .catch((err) => this.#logger.error(`Unexpected error while processing ${ref}`, { err }))
      .finally(() => this.#inFlight.delete(task));
    this.#inFlight.add(task);
    return true;
  }

  /**
   * A snapshot of the service state, served by the health endpoint. The
   * service is healthy while it is running and has processed a block (or
   * started) within `staleAfterMs`.
   */
  status() {
    const now = this.#now();
    const lastActivity = this.#lastBlock?.at ?? this.#startedAt;
    const healthy =
      this.#running && lastActivity !== null && now - lastActivity <= this.#staleAfterMs;
    return {
      status: healthy ? 'ok' : this.#running ? 'stalled' : 'stopped',
      healthy,
      account: this.#config.account,
      dryRun: this.#config.dryRun,
      rpcNode: this.#client.currentNode,
      startedAt: toIso(this.#startedAt),
      uptimeSeconds: this.#startedAt === null ? 0 : Math.floor((now - this.#startedAt) / 1000),
      lastBlock: this.#lastBlock && {
        number: this.#lastBlock.number,
        processedAt: toIso(this.#lastBlock.at),
      },
      pendingPosts: this.#inFlight.size,
      pendingBroadcasts: this.#throttle.pending,
      stats: { ...this.#stats },
    };
  }

  async #processPost({ author, permlink }) {
    const { account, postingKey: wif, voteWeight, commentVoteWeight } = this.#config;
    const ref = `@${author}/${permlink}`;

    const reblogged = await this.#broadcast(
      { intent: `reblog ${ref}`, done: `Reblogged ${ref}` },
      () => this.#client.reblog({ wif, account, author, permlink }),
    );
    if (!reblogged) {
      return;
    }
    this.#stats.reblogs += 1;

    if (voteWeight > 0) {
      const voted = await this.#broadcast(
        {
          intent: `upvote ${ref} (${formatWeight(voteWeight)})`,
          done: `Upvoted ${ref} (${formatWeight(voteWeight)})`,
        },
        () => this.#client.vote({ wif, voter: account, author, permlink, weight: voteWeight }),
      );
      if (voted) {
        this.#stats.votes += 1;
      }
    }

    if (!shouldComment({ author, permlink }, this.#config)) {
      return;
    }
    const replyPermlink = commentPermlink(new Date(this.#now()));
    const commented = await this.#broadcast(
      { intent: `comment on ${ref}`, done: `Commented on ${ref}` },
      () =>
        this.#client.comment({
          wif,
          parentAuthor: author,
          parentPermlink: permlink,
          author: account,
          permlink: replyPermlink,
          body: this.#config.comment,
          jsonMetadata: { tags: [this.#config.tags[0]], app: this.#appName },
        }),
    );
    if (!commented) {
      return;
    }
    this.#stats.comments += 1;

    if (commentVoteWeight > 0) {
      const replyRef = `@${account}/${replyPermlink}`;
      const voted = await this.#broadcast(
        {
          intent: `upvote own comment ${replyRef} (${formatWeight(commentVoteWeight)})`,
          done: `Upvoted own comment ${replyRef} (${formatWeight(commentVoteWeight)})`,
        },
        () =>
          this.#client.vote({
            wif,
            voter: account,
            author: account,
            permlink: replyPermlink,
            weight: commentVoteWeight,
          }),
      );
      if (voted) {
        this.#stats.votes += 1;
      }
    }
  }

  /**
   * Broadcasts a transaction through the throttle (or only logs it in
   * dry-run mode). Failures are logged and counted, never thrown.
   *
   * @returns {Promise<boolean>} whether the broadcast succeeded.
   */
  async #broadcast({ intent, done }, send) {
    if (this.#config.dryRun) {
      this.#logger.info(`[dry-run] Would ${intent}`);
      return true;
    }
    try {
      await this.#throttle.schedule(send);
      this.#logger.info(done);
      return true;
    } catch (err) {
      this.#stats.failures += 1;
      this.#logger.error(`Failed to ${intent}`, { err });
      return false;
    }
  }

  #recordBlock(blockNum) {
    this.#lastBlock = { number: blockNum, at: this.#now() };
    this.#stats.blocks += 1;
    this.#logger.debug(`Processed block ${blockNum}`);
  }

  #handleStreamError(err, { attempt, retryInMs }) {
    this.#logger.warn(`RPC request to ${this.#client.currentNode} failed`, {
      attempt,
      retryInMs,
      err,
    });
    this.#client.failover();
  }
}

function postRef(post) {
  return `@${post?.author}/${post?.permlink}`;
}

function formatWeight(weight) {
  return `${weight / 100}%`;
}

function toIso(timestamp) {
  return timestamp === null ? null : new Date(timestamp).toISOString();
}

module.exports = { MAX_PENDING_POSTS, RebloggerService };
