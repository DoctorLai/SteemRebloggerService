'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { BoundedSet, delay, settlesWithin } = require('../src/utils');

describe('delay', () => {
  it('resolves after the given time', async () => {
    const start = performance.now();
    await delay(20);
    assert.ok(performance.now() - start >= 15);
  });

  it('resolves early when the signal is aborted', async () => {
    const controller = new AbortController();
    const start = performance.now();
    const waiting = delay(10_000, { signal: controller.signal });
    controller.abort();
    await waiting;
    assert.ok(performance.now() - start < 1_000);
  });

  it('resolves immediately when the signal is already aborted', async () => {
    const start = performance.now();
    await delay(10_000, { signal: AbortSignal.abort() });
    assert.ok(performance.now() - start < 1_000);
  });
});

describe('settlesWithin', () => {
  it('returns true when the promise fulfils or rejects in time', async () => {
    assert.equal(await settlesWithin(Promise.resolve('ok'), 1_000), true);
    assert.equal(await settlesWithin(Promise.reject(new Error('boom')), 1_000), true);
  });

  it('returns false on timeout', async () => {
    assert.equal(await settlesWithin(new Promise(() => {}), 10), false);
  });
});

describe('BoundedSet', () => {
  it('evicts the oldest entry when full', () => {
    const set = new BoundedSet(2).add('a').add('b').add('c');
    assert.equal(set.size, 2);
    assert.equal(set.has('a'), false);
    assert.equal(set.has('b'), true);
    assert.equal(set.has('c'), true);
  });

  it('treats re-adding an entry as most recent', () => {
    const set = new BoundedSet(2).add('a').add('b').add('a').add('c');
    assert.equal(set.has('a'), true);
    assert.equal(set.has('b'), false);
  });

  it('requires a positive integer capacity', () => {
    for (const capacity of [0, -1, 1.5, '3']) {
      assert.throws(() => new BoundedSet(capacity), RangeError);
    }
  });
});
