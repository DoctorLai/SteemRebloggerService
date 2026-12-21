'use strict';

const assert = require('node:assert/strict');
const { formatMetrics } = require('../src/metrics');
const { makeStatus } = require('./helpers');

function samples(text) {
  return text.split('\n').filter((line) => line !== '' && !line.startsWith('#'));
}

describe('formatMetrics', () => {
  it('exposes the status as Prometheus gauges and counters', () => {
    const text = formatMetrics(makeStatus());
    assert.ok(text.endsWith('\n'));
    assert.deepEqual(samples(text), [
      'steem_reblogger_info{app="steem-reblogger-service/2.0.0",account="bot",dry_run="false",rpc_node="https://node.example"} 1',
      'steem_reblogger_up 1',
      'steem_reblogger_uptime_seconds 120',
      'steem_reblogger_last_block_number 100',
      'steem_reblogger_last_block_processed_timestamp_seconds 1797847320',
      'steem_reblogger_pending_posts 1',
      'steem_reblogger_pending_broadcasts 2',
      'steem_reblogger_reblogs_last_24h 3',
      'steem_reblogger_blocks_processed_total 40',
      'steem_reblogger_posts_matched_total 4',
      'steem_reblogger_posts_skipped_total 1',
      'steem_reblogger_reblogs_total 3',
      'steem_reblogger_votes_total 5',
      'steem_reblogger_comments_total 2',
      'steem_reblogger_failures_total 1',
    ]);
  });

  it('declares the type of every metric, marking counters as such', () => {
    const lines = formatMetrics(makeStatus()).trim().split('\n');
    for (const sample of samples(lines.join('\n'))) {
      const name = sample.split(/[{ ]/)[0];
      const type = lines.find((line) => line.startsWith(`# TYPE ${name} `))?.split(' ')[3];
      assert.equal(type, name.endsWith('_total') ? 'counter' : 'gauge', name);
      assert.ok(
        lines.some((line) => line.startsWith(`# HELP ${name} `)),
        name,
      );
    }
  });

  it('reports a stalled service without a processed block', () => {
    const text = formatMetrics(makeStatus({ healthy: false, lastBlock: null }));
    assert.ok(text.includes('\nsteem_reblogger_up 0\n'));
    assert.ok(text.includes('\nsteem_reblogger_last_block_number 0\n'));
    assert.ok(text.includes('\nsteem_reblogger_last_block_processed_timestamp_seconds 0\n'));
  });

  it('escapes label values', () => {
    const text = formatMetrics(makeStatus({ app: 'a"b\\c\nd' }));
    assert.ok(text.includes('app="a\\"b\\\\c\\nd"'));
  });
});
