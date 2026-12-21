'use strict';

const { silentLogger } = require('./logger');
const { delay, settlesWithin } = require('./utils');

/** Steem produces a block every 3 seconds. */
const DEFAULT_POLL_INTERVAL_MS = 3_000;
const DEFAULT_MIN_RETRY_DELAY_MS = 1_000;
const DEFAULT_MAX_RETRY_DELAY_MS = 30_000;
const DEFAULT_STOP_TIMEOUT_MS = 1_000;
/** Twenty blocks: longer than any normal gap, shorter than the 2-minute health threshold. */
const DEFAULT_STALL_TIMEOUT_MS = 60_000;

/**
 * Streams the operations of every new block, in order.
 *
 * Unlike `steem.api.streamOperations()`, which silently stops at the first
 * RPC error, this stream keeps running: failed requests are reported through
 * `onError` and retried with exponential backoff, and streaming resumes from
 * the first block that has not been processed yet, so no block is skipped.
 * A node that answers without ever providing a new block (it is stuck, or
 * behind the blocks already processed) is reported the same way after
 * `stallTimeoutMs`, so that the caller can fail over.
 */
class BlockStream {
  #client;
  #onOperation;
  #onBlock;
  #onError;
  #logger;
  #pollIntervalMs;
  #minRetryDelayMs;
  #maxRetryDelayMs;
  #stopTimeoutMs;
  #stallTimeoutMs;
  #sleep;
  #now;
  #lastProgressAt = 0;
  #nextBlock;
  #running = false;
  #abortController = null;
  #loop = Promise.resolve();

  /**
   * @param {object} options
   * @param {{ getDynamicGlobalProperties(): Promise<any>, getBlock(n: number): Promise<any> }} options.client
   * @param {(operation: [string, any], meta: { blockNum: number, timestamp?: string }) => unknown} options.onOperation
   *   called for every operation; exceptions are logged and do not stop the stream.
   * @param {(blockNum: number, block: any) => void} [options.onBlock] called after each block.
   * @param {(err: Error, info: { attempt: number, retryInMs: number }) => void} [options.onError]
   *   called when an RPC request fails, before the retry delay.
   * @param {import('./logger').Logger} [options.logger]
   * @param {number | null} [options.startBlock] first block to process; defaults to the current head block.
   * @param {number} [options.pollIntervalMs]
   * @param {number} [options.minRetryDelayMs]
   * @param {number} [options.maxRetryDelayMs]
   * @param {number} [options.stopTimeoutMs] how long {@link BlockStream#stop} waits for a pending request.
   * @param {number} [options.stallTimeoutMs] how long without a new block before an error is reported.
   * @param {(ms: number, options: { signal: AbortSignal }) => Promise<void>} [options.sleep]
   * @param {() => number} [options.now] clock in milliseconds.
   */
  constructor({
    client,
    onOperation,
    onBlock = () => {},
    onError = () => {},
    logger = silentLogger,
    startBlock = null,
    pollIntervalMs = DEFAULT_POLL_INTERVAL_MS,
    minRetryDelayMs = DEFAULT_MIN_RETRY_DELAY_MS,
    maxRetryDelayMs = DEFAULT_MAX_RETRY_DELAY_MS,
    stopTimeoutMs = DEFAULT_STOP_TIMEOUT_MS,
    stallTimeoutMs = DEFAULT_STALL_TIMEOUT_MS,
    sleep = delay,
    now = Date.now,
  }) {
    if (typeof onOperation !== 'function') {
      throw new TypeError('onOperation must be a function');
    }
    this.#client = client;
    this.#onOperation = onOperation;
    this.#onBlock = onBlock;
    this.#onError = onError;
    this.#logger = logger;
    this.#nextBlock = startBlock;
    this.#pollIntervalMs = pollIntervalMs;
    this.#minRetryDelayMs = minRetryDelayMs;
    this.#maxRetryDelayMs = maxRetryDelayMs;
    this.#stopTimeoutMs = stopTimeoutMs;
    this.#stallTimeoutMs = stallTimeoutMs;
    this.#sleep = sleep;
    this.#now = now;
  }

  get running() {
    return this.#running;
  }

  /** The next block that will be processed, or `null` before the first poll. */
  get nextBlock() {
    return this.#nextBlock;
  }

  start() {
    if (this.#running) {
      return;
    }
    this.#running = true;
    this.#lastProgressAt = this.#now();
    this.#abortController = new AbortController();
    this.#loop = this.#run(this.#abortController.signal);
  }

  /**
   * Stops streaming; no callback fires once this has been called. Resolves
   * when the polling loop has exited, or after `stopTimeoutMs` if an RPC
   * request is still pending (its result is then discarded).
   */
  async stop() {
    if (this.#running) {
      this.#running = false;
      this.#abortController.abort();
    }
    await settlesWithin(this.#loop, this.#stopTimeoutMs);
  }

  // Each loop checks its own signal, so a loop left waiting on a slow request
  // by stop() can never run alongside a loop created by a later start().
  async #run(signal) {
    let attempt = 0;
    while (!signal.aborted) {
      let waitMs = this.#pollIntervalMs;
      try {
        await this.#catchUp(signal);
        this.#checkProgress();
        attempt = 0;
      } catch (err) {
        if (signal.aborted) {
          break;
        }
        attempt += 1;
        waitMs = Math.min(this.#maxRetryDelayMs, this.#minRetryDelayMs * 2 ** (attempt - 1));
        this.#onError(err, { attempt, retryInMs: waitMs });
      }
      if (!signal.aborted) {
        await this.#sleep(waitMs, { signal });
      }
    }
  }

  async #catchUp(signal) {
    const properties = await this.#client.getDynamicGlobalProperties();
    if (signal.aborted) {
      return;
    }
    const headBlock = Number(properties?.head_block_number);
    if (!Number.isSafeInteger(headBlock) || headBlock < 1) {
      throw new Error('RPC node returned invalid dynamic global properties');
    }
    if (this.#nextBlock === null) {
      this.#nextBlock = headBlock;
    }
    while (this.#nextBlock <= headBlock) {
      const blockNum = this.#nextBlock;
      const block = await this.#client.getBlock(blockNum);
      if (signal.aborted || !block) {
        // Stopped meanwhile, or the node does not have the block yet: retry on the next poll.
        return;
      }
      this.#processBlock(blockNum, block);
      this.#nextBlock = blockNum + 1;
      this.#lastProgressAt = this.#now();
    }
  }

  #checkProgress() {
    const now = this.#now();
    if (now - this.#lastProgressAt >= this.#stallTimeoutMs) {
      // Give the next node a full period to deliver a block.
      this.#lastProgressAt = now;
      throw new Error(`No new block for ${Math.round(this.#stallTimeoutMs / 1000)} seconds`);
    }
  }

  #processBlock(blockNum, block) {
    const meta = { blockNum, timestamp: block.timestamp };
    const transactions = Array.isArray(block.transactions) ? block.transactions : [];
    for (const transaction of transactions) {
      const operations = Array.isArray(transaction?.operations) ? transaction.operations : [];
      for (const operation of operations) {
        this.#safely(() => this.#onOperation(operation, meta), blockNum);
      }
    }
    this.#safely(() => this.#onBlock(blockNum, block), blockNum);
  }

  #safely(callback, blockNum) {
    const report = (err) => this.#logger.error('Block handler failed', { block: blockNum, err });
    try {
      const result = callback();
      if (typeof result?.then === 'function') {
        result.then(undefined, report);
      }
    } catch (err) {
      report(err);
    }
  }
}

module.exports = { BlockStream };
