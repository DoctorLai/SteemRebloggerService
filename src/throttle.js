'use strict';

const { delay } = require('./utils');

/**
 * Runs asynchronous tasks one at a time, leaving at least `intervalMs`
 * between the end of one task and the start of the next.
 *
 * Steem rejects some operations that an account broadcasts too quickly
 * (for example more than one comment every 3 seconds), so every transaction
 * the service sends goes through a single throttle.
 */
class Throttle {
  #intervalMs;
  #sleep;
  #now;
  #tail = Promise.resolve();
  #lastFinishedAt = Number.NEGATIVE_INFINITY;
  #pending = 0;

  /**
   * @param {object} [options]
   * @param {number} [options.intervalMs] minimum gap between two tasks.
   * @param {(ms: number) => Promise<void>} [options.sleep] injectable for tests.
   * @param {() => number} [options.now] injectable clock for tests.
   */
  constructor({ intervalMs = 0, sleep = delay, now = Date.now } = {}) {
    if (!Number.isFinite(intervalMs) || intervalMs < 0) {
      throw new RangeError('intervalMs must be a non-negative number');
    }
    this.#intervalMs = intervalMs;
    this.#sleep = sleep;
    this.#now = now;
  }

  /** Number of tasks that are queued or running. */
  get pending() {
    return this.#pending;
  }

  /**
   * Queues `task`. A failing task does not affect the tasks queued after it.
   *
   * @template T
   * @param {() => Promise<T> | T} task
   * @returns {Promise<T>} settles with the task's outcome.
   */
  schedule(task) {
    this.#pending += 1;
    const run = this.#tail.then(async () => {
      try {
        const wait = this.#lastFinishedAt + this.#intervalMs - this.#now();
        if (wait > 0) {
          await this.#sleep(wait);
        }
        return await task();
      } finally {
        this.#lastFinishedAt = this.#now();
        this.#pending -= 1;
      }
    });
    this.#tail = run.catch(() => {});
    return run;
  }
}

module.exports = { Throttle };
