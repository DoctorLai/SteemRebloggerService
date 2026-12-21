'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const pkg = require('../package.json');
const { USAGE, main, parseCliArgs, start } = require('../src/cli');
const {
  FakeSteemClient,
  TEST_WIF,
  commentOp,
  createSink,
  getFreePort,
  waitFor,
} = require('./helpers');

const ROOT = path.join(__dirname, '..');

/** The current environment without REBLOGGER_* variables, for child processes. */
function cleanEnv() {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith('REBLOGGER_')),
  );
}

describe('parseCliArgs', () => {
  it('parses all options', () => {
    assert.deepEqual(parseCliArgs(['-c', 'bot.json', '--dry-run', '--check']), {
      config: 'bot.json',
      dryRun: true,
      check: true,
      version: false,
      help: false,
    });
    assert.equal(parseCliArgs(['-h']).help, true);
    assert.equal(parseCliArgs(['-v']).version, true);
  });

  it('rejects unknown options and positional arguments', () => {
    assert.throws(() => parseCliArgs(['--nope']), /Unknown option '--nope'/);
    assert.throws(() => parseCliArgs(['config.json']), /Unexpected argument 'config.json'/);
  });
});

describe('main', () => {
  let dir;

  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reblogger-cli-'));
  });

  afterAll(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  function run(argv, { env = {}, ...deps } = {}) {
    const stdout = createSink();
    const stderr = createSink();
    const exit = main(argv, { env, cwd: dir, stdout, stderr, ...deps });
    return { exit, stdout, stderr };
  }

  it('prints the usage with --help', async () => {
    const { exit, stdout } = run(['--help']);
    assert.equal(await exit, 0);
    assert.equal(stdout.text, USAGE);
  });

  it('prints the version with --version', async () => {
    const { exit, stdout } = run(['--version']);
    assert.equal(await exit, 0);
    assert.equal(stdout.text, `${pkg.version}\n`);
  });

  it('exits with 2 on invalid arguments', async () => {
    const { exit, stderr } = run(['--nope']);
    assert.equal(await exit, 2);
    assert.match(stderr.text, /^Unknown option '--nope'/);
    assert.ok(stderr.text.endsWith(USAGE));
  });

  it('exits with 1 and explains what is wrong with the configuration', async () => {
    const { exit, stderr } = run([], { env: { REBLOGGER_TAGS: 'coding' } });
    assert.equal(await exit, 1);
    assert.match(stderr.text, /^Invalid configuration:\n {2}- "account" is required/);
  });

  it('validates the configuration with --check without revealing the key', async () => {
    const { exit, stdout } = run(['--check'], {
      env: { REBLOGGER_ACCOUNT: 'bot', REBLOGGER_TAGS: 'coding', REBLOGGER_POSTING_KEY: TEST_WIF },
    });
    assert.equal(await exit, 0);
    assert.match(stdout.text, /^Configuration is valid \(source: environment variables\)\n/);
    assert.match(stdout.text, /"postingKey": "<redacted>"/);
    assert.ok(!stdout.text.includes(TEST_WIF));
  });

  it('does not require a posting key with --dry-run', async () => {
    const { exit, stdout } = run(['--check', '--dry-run'], {
      env: { REBLOGGER_ACCOUNT: 'bot', REBLOGGER_TAGS: 'coding' },
    });
    assert.equal(await exit, 0);
    assert.match(stdout.text, /"dryRun": true/);
  });

  it('reads the file given with --config and prints configuration warnings', async () => {
    const file = path.join(dir, 'bot.json');
    fs.writeFileSync(
      file,
      JSON.stringify({ account: 'bot', tags: ['coding'], dry_run: true, extra: 1 }),
    );
    const { exit, stdout, stderr } = run(['--check', '--config', file]);
    assert.equal(await exit, 0);
    assert.match(stdout.text, new RegExp(`source: ${file.replace(/[\\.]/g, '\\$&')}`));
    assert.match(stderr.text, /WARN {2}Unknown configuration key "extra" is ignored/);
  });

  it('runs the service until SIGTERM, serving the health endpoint', async () => {
    const port = await getFreePort();
    const client = new FakeSteemClient({ head: 100, operations: { 100: [commentOp()] } });
    const signals = new EventEmitter();
    const { exit, stdout } = run([], {
      signals,
      createClient: () => client,
      env: {
        REBLOGGER_ACCOUNT: 'bot',
        REBLOGGER_TAGS: 'coding',
        REBLOGGER_DRY_RUN: 'true',
        REBLOGGER_HEALTH_PORT: String(port),
      },
    });

    await waitFor(() => stdout.text.includes('[dry-run] Would reblog @alice/hello-world'));
    const response = await fetch(`http://127.0.0.1:${port}/health`);
    assert.equal(response.status, 200);
    const health = await response.json();
    assert.equal(health.account, 'bot');
    assert.equal(health.lastBlock.number, 100);

    signals.emit('SIGTERM');
    assert.equal(await exit, 0);
    assert.match(stdout.text, /Received SIGTERM, shutting down/);
    assert.match(stdout.text, /Shutdown complete\n$/);
    assert.equal(signals.listenerCount('SIGINT') + signals.listenerCount('SIGTERM'), 0);
    await assert.rejects(fetch(`http://127.0.0.1:${port}/health`));
  });

  it('fails to start when the health port is already in use', async () => {
    const blocker = net.createServer();
    await new Promise((resolve) => blocker.listen(0, resolve));
    try {
      const { exit } = run([], {
        signals: new EventEmitter(),
        env: {
          REBLOGGER_ACCOUNT: 'bot',
          REBLOGGER_TAGS: 'coding',
          REBLOGGER_DRY_RUN: 'true',
          REBLOGGER_HEALTH_PORT: String(blocker.address().port),
        },
      });
      await assert.rejects(exit, { code: 'EADDRINUSE' });
    } finally {
      await new Promise((resolve) => blocker.close(resolve));
    }
  });
});

describe('start', () => {
  it('exits with the code returned by main', async () => {
    const exits = [];
    await start({ run: async () => 3, exit: (code) => exits.push(code) });
    assert.deepEqual(exits, [3]);
  });

  it('reports fatal errors and exits with 1', async () => {
    const exits = [];
    const stderr = createSink();
    await start({
      run: async () => {
        throw new Error('boom');
      },
      exit: (code) => exits.push(code),
      stderr,
    });
    assert.deepEqual(exits, [1]);
    assert.match(stderr.text, /^Fatal error: Error: boom\n/);
  });
});

describe('executables', () => {
  const execFileAsync = promisify(execFile);

  it('keeps the legacy reblogger.js entry point working', async () => {
    const { stdout } = await execFileAsync(process.execPath, ['reblogger.js', '--version'], {
      cwd: ROOT,
      env: cleanEnv(),
    });
    assert.equal(stdout, `${pkg.version}\n`);
  });

  it('exits with the status code returned by main', async () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), 'reblogger-exec-'));
    try {
      await assert.rejects(
        execFileAsync(process.execPath, [path.join(ROOT, 'src', 'cli.js')], {
          cwd: empty,
          env: cleanEnv(),
        }),
        (err) => err.code === 1 && /Invalid configuration/.test(err.stderr),
      );
    } finally {
      fs.rmSync(empty, { recursive: true, force: true });
    }
  });
});
