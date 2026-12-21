'use strict';

const { silentLogger } = require('./logger');

const DEFAULT_TIMEOUT_MS = 30_000;

/**
 * A thin promise-based wrapper around steem-js with RPC node failover.
 *
 * steem-js keeps its connection settings in a process-wide singleton, so
 * create only one client per process. Requests go through `fetch` with a
 * timeout so a hung node cannot stall the service.
 */
class SteemClient {
  #steem;
  #nodes;
  #index = 0;
  #fetch;
  #timeoutMs;
  #logger;

  /**
   * @param {object} options
   * @param {readonly string[]} options.nodes HTTP(S) RPC endpoints, used in order.
   * @param {object} [options.steem] the steem-js module (injectable for tests).
   * @param {typeof fetch} [options.fetch] fetch implementation for RPC requests.
   * @param {number} [options.timeoutMs] per-request timeout.
   * @param {import('./logger').Logger} [options.logger]
   */
  constructor({
    nodes,
    steem = require('steem'),
    fetch = globalThis.fetch,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    logger = silentLogger,
  }) {
    if (!Array.isArray(nodes) || nodes.length === 0) {
      throw new TypeError('At least one RPC node is required');
    }
    this.#steem = steem;
    this.#nodes = [...nodes];
    this.#fetch = fetch;
    this.#timeoutMs = timeoutMs;
    this.#logger = logger;
    this.#useNode(0);
  }

  /** The RPC node currently in use. */
  get currentNode() {
    return this.#nodes[this.#index];
  }

  /**
   * Switches to the next RPC node (round robin).
   *
   * @returns {string} the node now in use.
   */
  failover() {
    if (this.#nodes.length > 1) {
      const previous = this.currentNode;
      this.#useNode((this.#index + 1) % this.#nodes.length);
      this.#logger.warn('Switched RPC node', { from: previous, to: this.currentNode });
    }
    return this.currentNode;
  }

  getDynamicGlobalProperties() {
    return call(this.#steem.api, 'getDynamicGlobalProperties');
  }

  /** @param {number} blockNum */
  getBlock(blockNum) {
    return call(this.#steem.api, 'getBlock', blockNum);
  }

  /**
   * @param {string[]} names account names.
   * @returns {Promise<object[]>} the accounts that exist, including their raw `reputation`.
   */
  getAccounts(names) {
    return call(this.#steem.api, 'getAccounts', names);
  }

  /**
   * Reblogs (resteems) a post: a `custom_json` operation with id `follow`.
   *
   * @param {{ wif: string, account: string, author: string, permlink: string }} params
   */
  reblog({ wif, account, author, permlink }) {
    const json = JSON.stringify(['reblog', { account, author, permlink }]);
    return call(this.#steem.broadcast, 'customJson', wif, [], [account], 'follow', json);
  }

  /**
   * @param {{ wif: string, voter: string, author: string, permlink: string, weight: number }} params
   *   `weight` is in basis points (10000 = 100%).
   */
  vote({ wif, voter, author, permlink, weight }) {
    return call(this.#steem.broadcast, 'vote', wif, voter, author, permlink, weight);
  }

  /**
   * @param {object} params
   * @param {string} params.wif
   * @param {string} params.parentAuthor
   * @param {string} params.parentPermlink
   * @param {string} params.author
   * @param {string} params.permlink
   * @param {string} [params.title]
   * @param {string} params.body
   * @param {object} [params.jsonMetadata]
   */
  comment({
    wif,
    parentAuthor,
    parentPermlink,
    author,
    permlink,
    title = '',
    body,
    jsonMetadata = {},
  }) {
    return call(
      this.#steem.broadcast,
      'comment',
      wif,
      parentAuthor,
      parentPermlink,
      author,
      permlink,
      title,
      body,
      jsonMetadata,
    );
  }

  #useNode(index) {
    this.#index = index;
    const fetchImpl = this.#fetch;
    const timeoutMs = this.#timeoutMs;
    this.#steem.api.setOptions({
      url: this.currentNode,
      fetchMethod: (resource, init) =>
        fetchImpl(resource, { ...init, signal: AbortSignal.timeout(timeoutMs) }),
    });
  }
}

/** Calls a callback-style steem-js method and returns a promise. */
function call(target, method, ...args) {
  return new Promise((resolve, reject) => {
    target[method](...args, (err, result) => {
      if (err) {
        reject(toError(err));
      } else {
        resolve(result);
      }
    });
  });
}

function toError(err) {
  if (err instanceof Error) {
    return err;
  }
  return new Error(typeof err === 'string' ? err : (err?.message ?? JSON.stringify(err)));
}

module.exports = { SteemClient };
