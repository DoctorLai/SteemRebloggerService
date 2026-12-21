'use strict';

const net = require('node:net');
const steem = require('steem');
const { resolveConfig } = require('../../src/config');

/** A syntactically valid posting key derived from dummy credentials. Not a real account key. */
const TEST_WIF = steem.auth.toWif('reblogger-test', 'not-a-real-password', 'posting');

/**
 * Builds a validated configuration for tests. Broadcasts are not throttled
 * by default so tests run fast.
 *
 * @param {Record<string, unknown>} [values] config.json style overrides.
 */
function makeConfig(values = {}) {
  return resolveConfig({
    values: {
      account: 'bot',
      posting_key: TEST_WIF,
      tags: ['coding', 'programming'],
      interval: 0,
      ...values,
    },
  }).config;
}

/**
 * Builds a `comment` operation for a root post that matches {@link makeConfig}.
 *
 * @param {Record<string, unknown>} [overrides]
 */
function commentOp(overrides = {}) {
  return [
    'comment',
    {
      parent_author: '',
      parent_permlink: 'coding',
      author: 'alice',
      permlink: 'hello-world',
      title: 'Hello world',
      body: 'My first program.',
      json_metadata: JSON.stringify({ tags: ['coding', 'javascript'], app: 'steemit/0.2' }),
      ...overrides,
    },
  ];
}

/** A logger that records entries instead of printing them. */
function createRecordingLogger() {
  const entries = [];
  const record =
    (level) =>
    (message, fields = {}) =>
      entries.push({ level, message, fields });
  return {
    level: 'debug',
    entries,
    error: record('error'),
    warn: record('warn'),
    info: record('info'),
    debug: record('debug'),
    /** @param {string} [level] */
    messages(level) {
      return entries
        .filter((entry) => level === undefined || entry.level === level)
        .map((entry) => entry.message);
    },
  };
}

/** A writable-like sink that captures output. */
function createSink() {
  const chunks = [];
  return {
    write(chunk) {
      chunks.push(String(chunk));
      return true;
    },
    get text() {
      return chunks.join('');
    },
  };
}

/**
 * An in-memory blockchain plus broadcast recorder implementing the
 * interface the service expects from {@link import('../../src/steem-client').SteemClient}.
 */
class FakeSteemClient {
  /**
   * @param {object} [options]
   * @param {number} [options.head] head block number.
   * @param {Record<number, unknown[]>} [options.operations] operations per block number.
   * @param {(type: string, args: object) => Error | undefined} [options.failBroadcast]
   */
  constructor({ head = 100, operations = {}, failBroadcast = () => undefined } = {}) {
    this.head = head;
    this.operations = new Map(Object.entries(operations).map(([num, ops]) => [Number(num), ops]));
    this.failBroadcast = failBroadcast;
    /** Errors thrown by the next getDynamicGlobalProperties() calls, in order. */
    this.propertyErrors = [];
    /** Block numbers for which getBlock() returns null once. */
    this.unavailableBlocks = new Set();
    this.requestedBlocks = [];
    this.broadcasts = [];
    this.nodes = ['https://node-a.example', 'https://node-b.example'];
    this.nodeIndex = 0;
    this.failovers = 0;
  }

  get currentNode() {
    return this.nodes[this.nodeIndex];
  }

  failover() {
    this.failovers += 1;
    this.nodeIndex = (this.nodeIndex + 1) % this.nodes.length;
    return this.currentNode;
  }

  async getDynamicGlobalProperties() {
    const error = this.propertyErrors.shift();
    if (error) {
      throw error;
    }
    return { head_block_number: this.head };
  }

  async getBlock(blockNum) {
    this.requestedBlocks.push(blockNum);
    if (this.unavailableBlocks.delete(blockNum)) {
      return null;
    }
    const operations = this.operations.get(blockNum) ?? [];
    return {
      timestamp: '2026-12-21T00:00:00',
      transactions: operations.length > 0 ? [{ operations }] : [],
    };
  }

  async reblog(args) {
    return this.#record('reblog', args);
  }

  async vote(args) {
    return this.#record('vote', args);
  }

  async comment(args) {
    return this.#record('comment', args);
  }

  #record(type, args) {
    this.broadcasts.push({ type, ...args });
    const error = this.failBroadcast(type, args);
    if (error) {
      throw error;
    }
    return { id: `${type}-${this.broadcasts.length}` };
  }
}

/**
 * Polls `predicate` until it returns a truthy value.
 *
 * @param {() => unknown} predicate
 * @param {{ timeoutMs?: number, intervalMs?: number }} [options]
 */
async function waitFor(predicate, { timeoutMs = 3_000, intervalMs = 5 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) {
      throw new Error('Timed out waiting for condition');
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/** Resolves with a TCP port that is currently free on 127.0.0.1. */
async function getFreePort() {
  const server = net.createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  await new Promise((resolve) => server.close(resolve));
  return port;
}

module.exports = {
  FakeSteemClient,
  TEST_WIF,
  commentOp,
  createRecordingLogger,
  createSink,
  getFreePort,
  makeConfig,
  waitFor,
};
