'use strict';

/**
 * Resolves after `ms` milliseconds, or as soon as `signal` is aborted.
 * Never rejects, which keeps interruptible polling loops simple.
 *
 * @param {number} ms
 * @param {{ signal?: AbortSignal }} [options]
 * @returns {Promise<void>}
 */
function delay(ms, { signal } = {}) {
  return new Promise((resolve) => {
    if (signal?.aborted) {
      resolve();
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

/**
 * Waits for `promise` to settle (fulfil or reject), but no longer than `ms`.
 *
 * @param {Promise<unknown>} promise
 * @param {number} ms
 * @returns {Promise<boolean>} `true` if the promise settled in time.
 */
async function settlesWithin(promise, ms) {
  let timer;
  const timeout = new Promise((resolve) => {
    timer = setTimeout(resolve, ms, false);
  });
  try {
    return await Promise.race([
      promise.then(
        () => true,
        () => true,
      ),
      timeout,
    ]);
  } finally {
    clearTimeout(timer);
  }
}

/**
 * A set that keeps at most `capacity` entries, evicting the oldest first.
 * Used to remember recently processed posts without growing forever.
 */
class BoundedSet {
  #capacity;
  #items = new Set();

  /** @param {number} capacity */
  constructor(capacity) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError('capacity must be a positive integer');
    }
    this.#capacity = capacity;
  }

  get size() {
    return this.#items.size;
  }

  /** @param {unknown} value */
  has(value) {
    return this.#items.has(value);
  }

  /** @param {unknown} value */
  add(value) {
    this.#items.delete(value);
    this.#items.add(value);
    if (this.#items.size > this.#capacity) {
      this.#items.delete(this.#items.values().next().value);
    }
    return this;
  }
}

module.exports = { BoundedSet, delay, settlesWithin };
