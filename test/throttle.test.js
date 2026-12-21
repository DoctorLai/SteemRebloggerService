'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { Throttle } = require('../src/throttle');

/** A fake clock whose sleep() advances time instantly and records each wait. */
function fakeClock(start = 1_000) {
  const clock = { time: start, sleeps: [] };
  clock.now = () => clock.time;
  clock.sleep = async (ms) => {
    clock.sleeps.push(ms);
    clock.time += ms;
  };
  return clock;
}

describe('Throttle', () => {
  it('runs tasks one at a time, in order', async () => {
    const throttle = new Throttle();
    const events = [];
    let running = 0;
    const task = (name) => async () => {
      running += 1;
      assert.equal(running, 1, 'tasks must not overlap');
      events.push(`start ${name}`);
      await new Promise((resolve) => setTimeout(resolve, 5));
      events.push(`end ${name}`);
      running -= 1;
      return name;
    };

    const results = await Promise.all(['a', 'b', 'c'].map((name) => throttle.schedule(task(name))));
    assert.deepEqual(results, ['a', 'b', 'c']);
    assert.deepEqual(events, ['start a', 'end a', 'start b', 'end b', 'start c', 'end c']);
  });

  it('waits for the interval between consecutive tasks', async () => {
    const clock = fakeClock();
    const throttle = new Throttle({ intervalMs: 3_000, sleep: clock.sleep, now: clock.now });
    const startedAt = [];
    const task = (duration) => async () => {
      startedAt.push(clock.time);
      clock.time += duration;
    };

    await Promise.all([throttle.schedule(task(500)), throttle.schedule(task(0))]);
    assert.deepEqual(startedAt, [1_000, 4_500]);
    assert.deepEqual(clock.sleeps, [3_000]);

    clock.time += 10_000;
    await throttle.schedule(task(0));
    assert.deepEqual(clock.sleeps, [3_000], 'no wait once the interval has elapsed');
  });

  it('keeps going after a task fails', async () => {
    const throttle = new Throttle();
    const failing = throttle.schedule(async () => {
      throw new Error('boom');
    });
    const next = throttle.schedule(() => 'still runs');
    await assert.rejects(failing, /boom/);
    assert.equal(await next, 'still runs');
  });

  it('counts queued and running tasks', async () => {
    const throttle = new Throttle();
    let release;
    const blocked = throttle.schedule(() => new Promise((resolve) => (release = resolve)));
    const queued = throttle.schedule(() => 'done');
    assert.equal(throttle.pending, 2);
    await new Promise(setImmediate);
    release();
    await Promise.all([blocked, queued]);
    assert.equal(throttle.pending, 0);
  });

  it('rejects invalid intervals', () => {
    for (const intervalMs of [-1, Number.NaN, Number.POSITIVE_INFINITY]) {
      assert.throws(() => new Throttle({ intervalMs }), RangeError);
    }
  });
});
