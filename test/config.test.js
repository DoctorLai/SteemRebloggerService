'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  ConfigError,
  DEFAULT_RPC_NODES,
  describeConfig,
  isValidAccountName,
  loadConfig,
  resolveConfig,
} = require('../src/config');
const { TEST_WIF } = require('./helpers');

const MINIMAL = Object.freeze({ account: 'bot', posting_key: TEST_WIF, tags: ['coding'] });

function resolve(values, options = {}) {
  return resolveConfig({ values: { ...MINIMAL, ...values }, ...options });
}

function problemsOf(fn) {
  try {
    fn();
  } catch (err) {
    assert.ok(err instanceof ConfigError, `expected a ConfigError, got ${err}`);
    return err.problems;
  }
  assert.fail('expected a ConfigError');
}

describe('resolveConfig', () => {
  it('applies defaults to a minimal configuration', () => {
    const { config, warnings } = resolve();
    assert.deepEqual(warnings, []);
    assert.deepEqual(config, {
      account: 'bot',
      postingKey: TEST_WIF,
      rpcNodes: DEFAULT_RPC_NODES,
      tags: ['coding'],
      blacklist: [],
      blacklistTags: [],
      whitelist: [],
      minReputation: 0,
      maxReblogsPerDay: 0,
      voteWeight: 0,
      comment: '',
      commentBlacklist: [],
      commentVoteWeight: 500,
      intervalSeconds: 3,
      dryRun: false,
      logLevel: 'info',
      logFormat: 'text',
      healthPort: 0,
    });
  });

  it('returns a deeply frozen object', () => {
    const { config } = resolve();
    assert.ok(Object.isFrozen(config));
    assert.ok(Object.isFrozen(config.tags));
  });

  it('normalises account names and tags', () => {
    const { config } = resolve({
      account: ' @ILoveCoding ',
      tags: ['#Coding', 'coding', ' Programming '],
      blacklist: ['@Spammer', 'spammer'],
      blacklist_tags: ['#TEST'],
    });
    assert.equal(config.account, 'ilovecoding');
    assert.deepEqual(config.tags, ['coding', 'programming']);
    assert.deepEqual(config.blacklist, ['spammer']);
    assert.deepEqual(config.blacklistTags, ['test']);
  });

  it('accepts the legacy "rpc_node" setting', () => {
    const { config } = resolve({ rpc_node: 'https://api.justyy.com' });
    assert.deepEqual(config.rpcNodes, ['https://api.justyy.com']);
  });

  it('prefers "rpc_nodes" over "rpc_node" and warns about it', () => {
    const { config, warnings } = resolve({
      rpc_node: 'https://ignored.example',
      rpc_nodes: ['https://api.steemit.com'],
    });
    assert.deepEqual(config.rpcNodes, ['https://api.steemit.com']);
    assert.match(warnings[0], /"rpc_node" is ignored/);
  });

  it('warns about unknown keys', () => {
    const { warnings } = resolve({ votingpercentage: 100 });
    assert.deepEqual(warnings, ['Unknown configuration key "votingpercentage" is ignored']);
  });

  it('lets REBLOGGER_* environment variables override the file', () => {
    const { config } = resolve(
      { tags: ['ignored'], voting_percentage: 100 },
      {
        env: {
          REBLOGGER_TAGS: 'steem, #Coding ,',
          REBLOGGER_VOTING_PERCENTAGE: '2500',
          REBLOGGER_INTERVAL: '1.5',
          REBLOGGER_DRY_RUN: 'yes',
          REBLOGGER_LOG_LEVEL: 'DEBUG',
          REBLOGGER_HEALTH_PORT: '8080',
          REBLOGGER_RPC_NODES: 'https://a.example,https://b.example',
        },
      },
    );
    assert.deepEqual(config.tags, ['steem', 'coding']);
    assert.equal(config.voteWeight, 2500);
    assert.equal(config.intervalSeconds, 1.5);
    assert.equal(config.dryRun, true);
    assert.equal(config.logLevel, 'debug');
    assert.equal(config.healthPort, 8080);
    assert.deepEqual(config.rpcNodes, ['https://a.example', 'https://b.example']);
  });

  it('ignores empty environment variables', () => {
    const { config } = resolve({ comment: 'Nice post!' }, { env: { REBLOGGER_COMMENT: '' } });
    assert.equal(config.comment, 'Nice post!');
  });

  it('gives overrides precedence over environment variables', () => {
    const { config } = resolve(
      {},
      { env: { REBLOGGER_DRY_RUN: 'false' }, overrides: { dryRun: true } },
    );
    assert.equal(config.dryRun, true);
  });

  it('treats a blank posting key as missing', () => {
    const problems = problemsOf(() => resolve({ posting_key: '  ' }));
    assert.match(problems[0], /"posting_key" is required unless dry_run is enabled/);
  });

  it('does not require a posting key in dry-run mode', () => {
    const { config } = resolve({ posting_key: '', dry_run: true });
    assert.equal(config.postingKey, null);
  });

  it('rejects malformed posting keys without echoing them', () => {
    const secret = '5NotARealKeyButStillSecret';
    const problems = problemsOf(() => resolve({ posting_key: secret }));
    assert.equal(problems.length, 1);
    assert.match(problems[0], /not a valid private key/);
    assert.ok(!problems[0].includes(secret));
  });

  it('reports every problem at once', () => {
    const problems = problemsOf(() =>
      resolveConfig({
        values: {
          tags: [],
          voting_percentage: 10_001,
          comment_voting_percentage: 1.5,
          interval: -1,
          dry_run: 'maybe',
          log_format: 'xml',
          health_port: 70_000,
          rpc_nodes: ['wss://node.example', 'not a url'],
          blacklist: 'a--b',
          comment: 42,
        },
      }),
    );
    assert.deepEqual(problems, [
      '"account" is required (set it in the config file or REBLOGGER_ACCOUNT)',
      '"rpc_nodes" contains "wss://node.example", but only http:// and https:// endpoints are supported',
      '"blacklist" contains "a--b", which is not a valid Steem account name',
      '"voting_percentage" must be an integer between 0 and 10000 (10000 = 100%)',
      '"comment" must be a string',
      '"comment_voting_percentage" must be an integer between 0 and 10000 (10000 = 100%)',
      '"interval" must be a number of seconds >= 0',
      '"dry_run" must be true or false',
      '"log_format" must be one of: text, json',
      '"health_port" must be an integer between 0 and 65535 (0 disables it)',
      '"tags" must contain at least one tag',
    ]);
  });

  it('names the environment variable that caused a problem', () => {
    const problems = problemsOf(() => resolve({}, { env: { REBLOGGER_VOTING_PERCENTAGE: 'ten' } }));
    assert.match(problems[0], /^REBLOGGER_VOTING_PERCENTAGE must be an integer/);
  });

  it('rejects lists that contain non-strings', () => {
    const problems = problemsOf(() => resolve({ tags: ['coding', 7] }));
    assert.deepEqual(problems, ['"tags" must be a list of strings']);
  });

  it('validates the whitelist, reputation and daily limit settings', () => {
    const { config } = resolve(
      { whitelist: ['@Alice'] },
      { env: { REBLOGGER_MIN_REPUTATION: '35', REBLOGGER_MAX_REBLOGS_PER_DAY: '20' } },
    );
    assert.deepEqual(config.whitelist, ['alice']);
    assert.equal(config.minReputation, 35);
    assert.equal(config.maxReblogsPerDay, 20);

    const problems = problemsOf(() =>
      resolve({ whitelist: ['not valid'], min_reputation: 101, max_reblogs_per_day: -1 }),
    );
    assert.deepEqual(problems, [
      '"whitelist" contains "not valid", which is not a valid Steem account name',
      '"min_reputation" must be an integer between 0 and 100 (0 disables the check)',
      '"max_reblogs_per_day" must be an integer between 0 and 10000 (0 means unlimited)',
    ]);
  });

  it('rejects malformed RPC node URLs', () => {
    const problems = problemsOf(() => resolve({ rpc_nodes: ['https://ok.example', 'not a url'] }));
    assert.deepEqual(problems, ['"rpc_nodes" contains "not a url", which is not a valid URL']);
  });
});

describe('isValidAccountName', () => {
  it('accepts valid Steem account names', () => {
    for (const name of [
      'abc',
      'ilovecoding',
      'justyy',
      'steem-dev',
      'a1b',
      'abc.def',
      'x'.repeat(16),
    ]) {
      assert.equal(isValidAccountName(name), true, name);
    }
  });

  it('rejects invalid Steem account names', () => {
    for (const name of [
      'ab',
      'x'.repeat(17),
      '1abc',
      'abc-',
      'a--bc',
      'ab.cde',
      'Abc',
      'a_bc',
      '',
    ]) {
      assert.equal(isValidAccountName(name), false, name);
    }
  });
});

describe('loadConfig', () => {
  let dir;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reblogger-config-'));
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function write(name, contents) {
    const file = path.join(dir, name);
    fs.writeFileSync(file, typeof contents === 'string' ? contents : JSON.stringify(contents));
    return file;
  }

  it('reads config.json from the working directory by default', () => {
    const cwd = fs.mkdtempSync(path.join(dir, 'cwd-'));
    fs.writeFileSync(path.join(cwd, 'config.json'), JSON.stringify(MINIMAL));
    const { config, file } = loadConfig({ cwd, env: {} });
    assert.equal(config.account, 'bot');
    assert.equal(file, path.join(cwd, 'config.json'));
  });

  it('falls back to environment variables when the default file is missing', () => {
    const cwd = fs.mkdtempSync(path.join(dir, 'empty-'));
    const { config, file } = loadConfig({
      cwd,
      env: { REBLOGGER_ACCOUNT: 'bot', REBLOGGER_TAGS: 'coding', REBLOGGER_DRY_RUN: 'true' },
    });
    assert.equal(file, null);
    assert.equal(config.account, 'bot');
  });

  it('uses $REBLOGGER_CONFIG when no file is given', () => {
    const file = write('from-env.json', { ...MINIMAL, account: 'fromenv' });
    const { config } = loadConfig({ env: { REBLOGGER_CONFIG: file } });
    assert.equal(config.account, 'fromenv');
  });

  it('fails when an explicitly chosen file does not exist', () => {
    assert.throws(
      () => loadConfig({ file: path.join(dir, 'missing.json'), env: {} }),
      (err) => err instanceof ConfigError && /Configuration file not found/.test(err.message),
    );
  });

  it('fails on invalid JSON', () => {
    const file = write('broken.json', '{ "account": "bot", // comment\n }');
    assert.throws(
      () => loadConfig({ file, env: {} }),
      (err) => err instanceof ConfigError && /is not valid JSON/.test(err.message),
    );
  });

  it('fails when the file does not contain an object', () => {
    const file = write('array.json', '["bot"]');
    assert.throws(() => loadConfig({ file, env: {} }), /must contain a JSON object/);
  });

  it('fails when the configuration path is not a readable file', () => {
    assert.throws(
      () => loadConfig({ file: dir, env: {} }),
      (err) => err instanceof ConfigError && /Cannot read configuration file/.test(err.message),
    );
  });

  it('reads the posting key from $REBLOGGER_POSTING_KEY_FILE', () => {
    const file = write('no-key.json', { account: 'bot', tags: ['coding'] });
    const keyFile = write('posting_key.txt', `${TEST_WIF}\n`);
    const { config } = loadConfig({ file, env: { REBLOGGER_POSTING_KEY_FILE: keyFile } });
    assert.equal(config.postingKey, TEST_WIF);
  });

  it('prefers $REBLOGGER_POSTING_KEY over the key file', () => {
    const file = write('no-key-2.json', { account: 'bot', tags: ['coding'] });
    const { config } = loadConfig({
      file,
      env: {
        REBLOGGER_POSTING_KEY: TEST_WIF,
        REBLOGGER_POSTING_KEY_FILE: path.join(dir, 'does-not-exist'),
      },
    });
    assert.equal(config.postingKey, TEST_WIF);
  });

  it('fails when the posting key file cannot be read', () => {
    const file = write('no-key-3.json', { account: 'bot', tags: ['coding'] });
    assert.throws(
      () => loadConfig({ file, env: { REBLOGGER_POSTING_KEY_FILE: path.join(dir, 'nope') } }),
      (err) =>
        err instanceof ConfigError && /Cannot read REBLOGGER_POSTING_KEY_FILE/.test(err.message),
    );
  });

  it('accepts the shipped config.example.json (in dry-run mode)', () => {
    const example = path.join(__dirname, '..', 'config.example.json');
    const { config, warnings } = loadConfig({
      file: example,
      env: {},
      overrides: { dryRun: true },
    });
    assert.deepEqual(warnings, []);
    assert.equal(config.account, 'ilovecoding');
    assert.ok(config.rpcNodes.length > 1);
  });
});

describe('describeConfig', () => {
  it('redacts the posting key', () => {
    const { config } = resolve();
    assert.equal(describeConfig(config).postingKey, '<redacted>');
    assert.ok(!JSON.stringify(describeConfig(config)).includes(TEST_WIF));
  });

  it('shows when no posting key is configured', () => {
    const { config } = resolve({ posting_key: '', dry_run: true });
    assert.equal(describeConfig(config).postingKey, '<not set>');
  });
});
