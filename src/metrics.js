'use strict';

const PREFIX = 'steem_reblogger';

/** Content type of the Prometheus text exposition format. */
const METRICS_CONTENT_TYPE = 'text/plain; version=0.0.4; charset=utf-8';

const COUNTERS = Object.freeze([
  ['blocks_processed_total', 'blocks', 'Blocks processed.'],
  ['posts_matched_total', 'matched', 'Posts that matched the rules.'],
  [
    'posts_skipped_total',
    'skipped',
    'Matching posts skipped by the daily limit, the reputation check or overload.',
  ],
  ['reblogs_total', 'reblogs', 'Successful reblogs.'],
  ['votes_total', 'votes', 'Successful votes, including votes on the bot comments.'],
  ['comments_total', 'comments', 'Successful comments.'],
  ['failures_total', 'failures', 'Failed broadcasts and reputation lookups.'],
]);

/**
 * Renders a service status (see `RebloggerService#status`) in the
 * Prometheus text exposition format.
 *
 * @param {object} status
 * @returns {string}
 */
function formatMetrics(status) {
  const lines = [];
  const add = (name, type, help, value, labels) => {
    lines.push(
      `# HELP ${PREFIX}_${name} ${help}`,
      `# TYPE ${PREFIX}_${name} ${type}`,
      `${PREFIX}_${name}${formatLabels(labels)} ${value}`,
    );
  };

  add('info', 'gauge', 'Information about the running service.', 1, {
    app: status.app,
    account: status.account,
    dry_run: status.dryRun,
    rpc_node: status.rpcNode,
  });
  add('up', 'gauge', 'Whether the service is healthy (1) or not (0).', status.healthy ? 1 : 0);
  add('uptime_seconds', 'gauge', 'Seconds since the service started.', status.uptimeSeconds);
  add(
    'last_block_number',
    'gauge',
    'Number of the last processed block.',
    status.lastBlock?.number ?? 0,
  );
  add(
    'last_block_processed_timestamp_seconds',
    'gauge',
    'Unix time at which the last block was processed.',
    status.lastBlock ? Date.parse(status.lastBlock.processedAt) / 1000 : 0,
  );
  add('pending_posts', 'gauge', 'Matching posts being processed.', status.pendingPosts);
  add('pending_broadcasts', 'gauge', 'Transactions waiting to be sent.', status.pendingBroadcasts);
  add('reblogs_last_24h', 'gauge', 'Reblogs in the last 24 hours.', status.reblogsLast24h);
  for (const [name, stat, help] of COUNTERS) {
    add(name, 'counter', help, status.stats[stat]);
  }
  return `${lines.join('\n')}\n`;
}

function formatLabels(labels) {
  if (!labels) {
    return '';
  }
  const pairs = Object.entries(labels).map(
    ([name, value]) => `${name}="${escapeLabelValue(String(value ?? ''))}"`,
  );
  return `{${pairs.join(',')}}`;
}

function escapeLabelValue(value) {
  return value.replace(/\\/g, '\\\\').replace(/\n/g, '\\n').replace(/"/g, '\\"');
}

module.exports = { METRICS_CONTENT_TYPE, formatMetrics };
