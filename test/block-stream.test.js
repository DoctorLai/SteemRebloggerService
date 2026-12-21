'use strict';

const assert = require('node:assert/strict');
const { BlockStream } = require('../src/block-stream');
const { FakeSteemClient, createRecordingLogger, waitFor } = require('./helpers');

/** Creates a stream whose sleeps are recorded and only yield to the event loop. */
function createStream(client, options = {}) {
  const seen = [];
  const errors = [];
  const sleeps = [];
  const logger = createRecordingLogger();
  const stream = new BlockStream({
    client,
    logger,
    onOperation: (operation, meta) => seen.push([meta.blockNum, operation[0]]),
    onError: (err, info) => errors.push({ message: err.message, ...info }),
    sleep: async (ms) => {
      sleeps.push(ms);
      await new Promise(setImmediate);
    },
    ...options,
  });
  return { stream, seen, errors, sleeps, logger };
}

describe('BlockStream', () => {
  it('starts at the head block and follows new blocks in order', async () => {
    const client = new FakeSteemClient({
      head: 100,
      operations: {
        99: [['vote', {}]],
        100: [['vote', {}]],
        101: [
          ['comment', {}],
          ['transfer', {}],
        ],
      },
    });
    const { stream, seen } = createStream(client);

    stream.start();
    await waitFor(() => seen.length === 1);
    client.head = 101;
    await waitFor(() => seen.length === 3);
    await stream.stop();

    assert.deepEqual(seen, [
      [100, 'vote'],
      [101, 'comment'],
      [101, 'transfer'],
    ]);
    assert.equal(client.requestedBlocks.includes(99), false);
    assert.equal(stream.nextBlock, 102);
  });

  it('catches up from an explicit start block', async () => {
    const client = new FakeSteemClient({ head: 105 });
    const blocks = [];
    const { stream } = createStream(client, {
      startBlock: 101,
      onBlock: (blockNum) => blocks.push(blockNum),
    });

    stream.start();
    await waitFor(() => blocks.length === 5);
    await stream.stop();

    assert.deepEqual(blocks, [101, 102, 103, 104, 105]);
  });

  it('retries failed requests with capped exponential backoff', async () => {
    const client = new FakeSteemClient({ head: 100 });
    client.propertyErrors.push(new Error('e1'), new Error('e2'), new Error('e3'));
    const { stream, errors, sleeps } = createStream(client, {
      startBlock: 100,
      minRetryDelayMs: 1_000,
      maxRetryDelayMs: 3_000,
      pollIntervalMs: 50,
    });

    stream.start();
    await waitFor(() => client.requestedBlocks.length === 1);
    await stream.stop();

    assert.deepEqual(errors, [
      { message: 'e1', attempt: 1, retryInMs: 1_000 },
      { message: 'e2', attempt: 2, retryInMs: 2_000 },
      { message: 'e3', attempt: 3, retryInMs: 3_000 },
    ]);
    assert.deepEqual(sleeps.slice(0, 4), [1_000, 2_000, 3_000, 50]);
  });

  it('resumes from the failed block without skipping any', async () => {
    const client = new FakeSteemClient({
      head: 100,
      operations: { 98: [['vote', {}]], 99: [['vote', {}]], 100: [['vote', {}]] },
    });
    const getBlock = client.getBlock.bind(client);
    let failed = false;
    client.getBlock = async (blockNum) => {
      if (blockNum === 99 && !failed) {
        failed = true;
        throw new Error('socket hang up');
      }
      return getBlock(blockNum);
    };
    const { stream, seen, errors } = createStream(client, { startBlock: 98 });

    stream.start();
    await waitFor(() => seen.length === 3);
    await stream.stop();

    assert.deepEqual(
      seen.map(([blockNum]) => blockNum),
      [98, 99, 100],
    );
    assert.equal(errors.length, 1);
  });

  it('waits for blocks the node does not have yet', async () => {
    const client = new FakeSteemClient({ head: 101, operations: { 101: [['vote', {}]] } });
    client.unavailableBlocks.add(101);
    const { stream, seen } = createStream(client, { startBlock: 101 });

    stream.start();
    await waitFor(() => seen.length === 1);
    await stream.stop();

    assert.deepEqual(client.requestedBlocks.slice(0, 2), [101, 101]);
    assert.deepEqual(seen, [[101, 'vote']]);
  });

  it('reports a node that stops providing new blocks, so that the caller can fail over', async () => {
    let now = 0;
    const client = new FakeSteemClient({ head: 100 });
    const { stream, errors, sleeps } = createStream(client, {
      now: () => now,
      stallTimeoutMs: 60_000,
    });

    stream.start();
    await waitFor(() => stream.nextBlock === 101);
    client.head = 90; // the node falls behind the blocks already processed
    now = 59_999;
    const polls = sleeps.length;
    await waitFor(() => sleeps.length > polls + 2);
    assert.deepEqual(errors, []);

    now = 60_000;
    await waitFor(() => errors.length === 1);
    assert.equal(errors[0].message, 'No new block for 60 seconds');
    assert.equal(errors[0].attempt, 1);

    client.head = 101; // the next node is up to date
    await waitFor(() => stream.nextBlock === 102);
    await stream.stop();
    assert.equal(errors.length, 1);
  });

  it('reports invalid dynamic global properties as an error', async () => {
    const client = new FakeSteemClient();
    client.getDynamicGlobalProperties = async () => ({});
    const { stream, errors } = createStream(client);

    stream.start();
    await waitFor(() => errors.length > 0);
    await stream.stop();

    assert.match(errors[0].message, /invalid dynamic global properties/);
  });

  it('logs handler failures without stopping', async () => {
    const client = new FakeSteemClient({
      head: 100,
      operations: {
        100: [
          ['a', {}],
          ['b', {}],
        ],
        101: [['c', {}]],
      },
    });
    const handled = [];
    const { stream, logger } = createStream(client, {
      startBlock: 100,
      onOperation: (operation) => {
        handled.push(operation[0]);
        if (operation[0] === 'a') {
          throw new Error('sync failure');
        }
        return operation[0] === 'b' ? Promise.reject(new Error('async failure')) : undefined;
      },
      onBlock: (blockNum) => {
        if (blockNum === 100) {
          throw new Error('block failure');
        }
      },
    });

    stream.start();
    await waitFor(() => handled.length === 2);
    client.head = 101;
    await waitFor(() => handled.length === 3 && logger.entries.length === 3);
    await stream.stop();

    assert.deepEqual(handled, ['a', 'b', 'c']);
    assert.deepEqual(
      logger.entries.map((entry) => [entry.level, entry.message, entry.fields.err.message]),
      [
        ['error', 'Block handler failed', 'sync failure'],
        ['error', 'Block handler failed', 'block failure'],
        ['error', 'Block handler failed', 'async failure'],
      ],
    );
  });

  it('stops promptly while waiting for the next poll', async () => {
    const client = new FakeSteemClient({ head: 100 });
    const { stream } = createStream(client, { pollIntervalMs: 60_000, sleep: undefined });

    stream.start();
    stream.start();
    await waitFor(() => client.requestedBlocks.length === 1);
    const start = performance.now();
    await stream.stop();

    assert.ok(performance.now() - start < 1_000);
    assert.equal(stream.running, false);
  });

  it('does not wait for a hung request on stop and discards its result', async () => {
    const client = new FakeSteemClient({ head: 100, operations: { 100: [['vote', {}]] } });
    let respond;
    client.getDynamicGlobalProperties = () => new Promise((resolve) => (respond = resolve));
    const { stream, seen } = createStream(client, { stopTimeoutMs: 10 });

    stream.start();
    await waitFor(() => respond !== undefined);
    await stream.stop();
    respond({ head_block_number: 100 });
    await new Promise(setImmediate);

    assert.deepEqual(seen, []);
    assert.deepEqual(client.requestedBlocks, []);
  });

  it('can be stopped before it was started', async () => {
    const { stream } = createStream(new FakeSteemClient());
    await stream.stop();
    assert.equal(stream.running, false);
  });

  it('requires an operation handler', () => {
    assert.throws(() => new BlockStream({ client: new FakeSteemClient() }), TypeError);
  });
});
