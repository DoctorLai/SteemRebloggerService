'use strict';

const assert = require('node:assert/strict');
const { SteemClient } = require('../src/steem-client');
const { TEST_WIF, createRecordingLogger } = require('./helpers');

/** A minimal stand-in for the steem-js module with callback-style methods. */
function fakeSteem({ api = {}, broadcast = {} } = {}) {
  const options = [];
  return {
    options,
    api: { setOptions: (value) => options.push(value), ...api },
    broadcast,
  };
}

/**
 * A fetch implementation that answers steem-js JSON-RPC requests from
 * `handlers` (keyed by method name) and records every request.
 */
function rpcStub(handlers) {
  const requests = [];
  const fetch = async (url, init) => {
    const request = JSON.parse(init.body);
    const [api, method, params] = request.params;
    requests.push({ url, api, method, params, signal: init.signal });
    const handler = handlers[method];
    if (!handler) {
      throw new Error(`Unexpected RPC method ${method}`);
    }
    const outcome = await handler(params);
    return {
      ok: true,
      status: 200,
      statusText: 'OK',
      json: async () => ({ jsonrpc: '2.0', id: request.id, ...outcome }),
    };
  };
  return { fetch, requests };
}

const CHAIN_HANDLERS = {
  get_dynamic_global_properties: () => ({
    result: {
      head_block_number: 1_000,
      last_irreversible_block_num: 990,
      time: '2026-12-21T10:00:00',
    },
  }),
  get_block_header: () => ({ result: { previous: `000003dd${'ab'.repeat(16)}` } }),
};

describe('SteemClient', () => {
  describe('with a stubbed steem-js module', () => {
    it('connects to the first node through a fetch with a timeout', async () => {
      const steem = fakeSteem();
      const calls = [];
      const fetch = async (url, init) => {
        calls.push({ url, init });
        return 'response';
      };
      const client = new SteemClient({ nodes: ['https://a.example'], steem, fetch, timeoutMs: 5 });

      assert.equal(client.currentNode, 'https://a.example');
      assert.equal(steem.options.length, 1);
      assert.equal(steem.options[0].url, 'https://a.example');
      assert.equal(
        await steem.options[0].fetchMethod('https://a.example', { body: '{}' }),
        'response',
      );
      assert.equal(calls[0].init.body, '{}');
      assert.ok(calls[0].init.signal instanceof AbortSignal);
    });

    it('fails over to the next node, round robin', () => {
      const steem = fakeSteem();
      const logger = createRecordingLogger();
      const client = new SteemClient({
        nodes: ['https://a.example', 'https://b.example'],
        steem,
        logger,
      });

      assert.equal(client.failover(), 'https://b.example');
      assert.equal(client.failover(), 'https://a.example');
      assert.deepEqual(
        steem.options.map((options) => options.url),
        ['https://a.example', 'https://b.example', 'https://a.example'],
      );
      assert.deepEqual(logger.entries[0], {
        level: 'warn',
        message: 'Switched RPC node',
        fields: { from: 'https://a.example', to: 'https://b.example' },
      });
    });

    it('keeps the only node when there is nothing to fail over to', () => {
      const steem = fakeSteem();
      const client = new SteemClient({ nodes: ['https://a.example'], steem });
      assert.equal(client.failover(), 'https://a.example');
      assert.equal(steem.options.length, 1);
    });

    it('requires at least one node', () => {
      assert.throws(() => new SteemClient({ nodes: [], steem: fakeSteem() }), TypeError);
      assert.throws(() => new SteemClient({ steem: fakeSteem() }), TypeError);
    });

    it('converts callback results into promises', async () => {
      const steem = fakeSteem({
        api: {
          getBlock: (blockNum, callback) => callback(null, { number: blockNum }),
          getDynamicGlobalProperties: (callback) => callback('', { head_block_number: 7 }),
        },
      });
      const client = new SteemClient({ nodes: ['https://a.example'], steem });
      assert.deepEqual(await client.getBlock(42), { number: 42 });
      assert.deepEqual(await client.getDynamicGlobalProperties(), { head_block_number: 7 });
    });

    it('always rejects with Error instances', async () => {
      const failures = [
        new Error('real error'),
        'plain string',
        { message: 'object' },
        { code: 1 },
      ];
      for (const failure of failures) {
        const steem = fakeSteem({ api: { getBlock: (_, callback) => callback(failure) } });
        const client = new SteemClient({ nodes: ['https://a.example'], steem });
        await assert.rejects(client.getBlock(1), (err) => {
          assert.ok(err instanceof Error);
          return true;
        });
      }
      const steem = fakeSteem({ api: { getBlock: (_, callback) => callback({ code: 1 }) } });
      const client = new SteemClient({ nodes: ['https://a.example'], steem });
      await assert.rejects(client.getBlock(1), { message: '{"code":1}' });
    });
  });

  describe('with the real steem-js library (network stubbed)', () => {
    it('reads chain data with the legacy JSON-RPC call format', async () => {
      const { fetch, requests } = rpcStub({
        ...CHAIN_HANDLERS,
        get_block: ([blockNum]) => ({
          result: { block_id: `block-${blockNum}`, transactions: [] },
        }),
        get_accounts: ([names]) => ({
          result: names.map((name) => ({ name, reputation: '40845997808' })),
        }),
      });
      const client = new SteemClient({ nodes: ['https://rpc.example'], fetch });

      assert.equal((await client.getDynamicGlobalProperties()).head_block_number, 1_000);
      assert.deepEqual(await client.getBlock(123), { block_id: 'block-123', transactions: [] });
      assert.deepEqual(await client.getAccounts(['alice']), [
        { name: 'alice', reputation: '40845997808' },
      ]);
      assert.deepEqual(
        requests.map(({ url, api, method, params }) => [url, api, method, params]),
        [
          ['https://rpc.example', 'database_api', 'get_dynamic_global_properties', []],
          ['https://rpc.example', 'database_api', 'get_block', [123]],
          ['https://rpc.example', 'database_api', 'get_accounts', [['alice']]],
        ],
      );
    });

    it('signs and broadcasts reblog, vote and comment transactions', async () => {
      const transactions = [];
      const { fetch } = rpcStub({
        ...CHAIN_HANDLERS,
        broadcast_transaction_synchronous: ([transaction]) => {
          transactions.push(transaction);
          return { result: { id: 'abc', block_num: 1_001, trx_num: 0, expired: false } };
        },
      });
      const client = new SteemClient({ nodes: ['https://rpc.example'], fetch });

      await client.reblog({ wif: TEST_WIF, account: 'bot', author: 'alice', permlink: 'hello' });
      await client.vote({
        wif: TEST_WIF,
        voter: 'bot',
        author: 'alice',
        permlink: 'hello',
        weight: 500,
      });
      await client.comment({
        wif: TEST_WIF,
        parentAuthor: 'alice',
        parentPermlink: 'hello',
        author: 'bot',
        permlink: 'reply',
        body: 'Resteemed!',
        jsonMetadata: { tags: ['coding'], app: 'test/1.0' },
      });

      assert.deepEqual(
        transactions.map((transaction) => transaction.operations),
        [
          [
            [
              'custom_json',
              {
                required_auths: [],
                required_posting_auths: ['bot'],
                id: 'follow',
                json: '["reblog",{"account":"bot","author":"alice","permlink":"hello"}]',
              },
            ],
          ],
          [['vote', { voter: 'bot', author: 'alice', permlink: 'hello', weight: 500 }]],
          [
            [
              'comment',
              {
                parent_author: 'alice',
                parent_permlink: 'hello',
                author: 'bot',
                permlink: 'reply',
                title: '',
                body: 'Resteemed!',
                json_metadata: '{"tags":["coding"],"app":"test/1.0"}',
              },
            ],
          ],
        ],
      );
      for (const transaction of transactions) {
        assert.equal(transaction.signatures.length, 1);
        assert.match(transaction.signatures[0], /^[0-9a-f]{130}$/);
        assert.equal(transaction.ref_block_num, 989);
        assert.equal(transaction.expiration, '2026-12-21T10:10:00');
      }
    });

    it('surfaces RPC errors with their message', async () => {
      const { fetch } = rpcStub({
        ...CHAIN_HANDLERS,
        broadcast_transaction_synchronous: () => ({
          error: {
            code: -32000,
            message: 'Assert Exception: You may only comment once every 3 seconds.',
          },
        }),
      });
      const client = new SteemClient({ nodes: ['https://rpc.example'], fetch });
      await assert.rejects(
        client.comment({
          wif: TEST_WIF,
          parentAuthor: 'alice',
          parentPermlink: 'hello',
          author: 'bot',
          permlink: 'reply',
          body: 'Hi',
        }),
        /once every 3 seconds/,
      );
    });

    it('sends requests to the new node after a failover', async () => {
      const { fetch, requests } = rpcStub(CHAIN_HANDLERS);
      const client = new SteemClient({ nodes: ['https://a.example', 'https://b.example'], fetch });

      await client.getDynamicGlobalProperties();
      client.failover();
      await client.getDynamicGlobalProperties();

      assert.deepEqual(
        requests.map((request) => request.url),
        ['https://a.example', 'https://b.example'],
      );
    });

    it('aborts requests that exceed the timeout', async () => {
      const hangingFetch = (_url, init) =>
        new Promise((_resolve, reject) => {
          // Keeps the event loop alive like a real pending socket would.
          const pendingSocket = setTimeout(() => {}, 10_000);
          init.signal.addEventListener('abort', () => {
            clearTimeout(pendingSocket);
            reject(init.signal.reason);
          });
        });
      const client = new SteemClient({
        nodes: ['https://slow.example'],
        fetch: hangingFetch,
        timeoutMs: 20,
      });
      await assert.rejects(client.getDynamicGlobalProperties(), { name: 'TimeoutError' });
    });
  });
});
