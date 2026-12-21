#!/usr/bin/env node
'use strict';

const { parseArgs } = require('node:util');
const pkg = require('../package.json');
const { ConfigError, describeConfig, loadConfig } = require('./config');
const { closeServer, createHealthServer, listen } = require('./health-server');
const { createLogger } = require('./logger');
const { RebloggerService } = require('./service');
const { SteemClient } = require('./steem-client');

const APP_NAME = `${pkg.name}/${pkg.version}`;
const SHUTDOWN_SIGNALS = Object.freeze(['SIGINT', 'SIGTERM']);

const USAGE = `Usage: steem-reblogger [options]

Watches the Steem blockchain and reblogs, upvotes and comments on posts
that match the configured tags.

Options:
  -c, --config <file>  configuration file (default: $REBLOGGER_CONFIG or ./config.json)
      --dry-run        log the actions that would be taken without broadcasting
      --check          validate the configuration, print it and exit
  -v, --version        print the version and exit
  -h, --help           print this help and exit

Every setting can also be provided through a REBLOGGER_<SETTING> environment
variable (for example REBLOGGER_POSTING_KEY). See docs/configuration.md.
`;

/**
 * @param {string[]} argv command line arguments (without `node` and the script).
 * @returns {{ config?: string, dryRun: boolean, check: boolean, version: boolean, help: boolean }}
 * @throws {TypeError} on unknown or malformed options.
 */
function parseCliArgs(argv) {
  const { values } = parseArgs({
    args: argv,
    options: {
      config: { type: 'string', short: 'c' },
      'dry-run': { type: 'boolean', default: false },
      check: { type: 'boolean', default: false },
      version: { type: 'boolean', short: 'v', default: false },
      help: { type: 'boolean', short: 'h', default: false },
    },
    strict: true,
    allowPositionals: false,
  });
  return {
    config: values.config,
    dryRun: values['dry-run'],
    check: values.check,
    version: values.version,
    help: values.help,
  };
}

/**
 * Runs the command line interface.
 *
 * @param {string[]} [argv]
 * @param {object} [deps] injectable dependencies (used by the tests).
 * @param {Record<string, string | undefined>} [deps.env]
 * @param {string} [deps.cwd]
 * @param {{ write(chunk: string): unknown }} [deps.stdout]
 * @param {{ write(chunk: string): unknown }} [deps.stderr]
 * @param {import('node:events').EventEmitter} [deps.signals] emitter of SIGINT / SIGTERM.
 * @param {(config: object, logger: object) => object} [deps.createClient]
 * @returns {Promise<number>} the process exit code.
 */
async function main(argv = process.argv.slice(2), deps = {}) {
  const {
    env = process.env,
    cwd = process.cwd(),
    stdout = process.stdout,
    stderr = process.stderr,
    signals = process,
    createClient = (config, logger) => new SteemClient({ nodes: config.rpcNodes, logger }),
  } = deps;

  let args;
  try {
    args = parseCliArgs(argv);
  } catch (err) {
    stderr.write(`${err.message}\n\n${USAGE}`);
    return 2;
  }
  if (args.help) {
    stdout.write(USAGE);
    return 0;
  }
  if (args.version) {
    stdout.write(`${pkg.version}\n`);
    return 0;
  }

  let loaded;
  try {
    loaded = loadConfig({
      file: args.config,
      env,
      cwd,
      overrides: args.dryRun ? { dryRun: true } : {},
    });
  } catch (err) {
    if (err instanceof ConfigError) {
      stderr.write(`${err.message}\n`);
      return 1;
    }
    throw err;
  }

  const { config, warnings, file } = loaded;
  const source = file ?? 'environment variables';
  const logger = createLogger({
    level: config.logLevel,
    format: config.logFormat,
    stdout,
    stderr,
  });
  for (const warning of warnings) {
    logger.warn(warning);
  }

  if (args.check) {
    stdout.write(
      `Configuration is valid (source: ${source})\n${JSON.stringify(
        describeConfig(config),
        null,
        2,
      )}\n`,
    );
    return 0;
  }

  logger.info(`Starting ${APP_NAME}`, { config: source });
  logger.debug('Effective configuration', { config: describeConfig(config) });
  const client = createClient(config, logger);
  const service = new RebloggerService({ config, client, logger, appName: APP_NAME });
  return runUntilSignal({ service, config, logger, signals });
}

async function runUntilSignal({ service, config, logger, signals }) {
  let server = null;
  if (config.healthPort > 0) {
    server = createHealthServer({ getStatus: () => service.status(), logger });
    await listen(server, config.healthPort);
    logger.info(`Monitoring endpoints listening on port ${config.healthPort}`, {
      paths: '/health,/metrics',
    });
  }
  service.start();
  const signal = await waitForSignal(signals);
  logger.info(`Received ${signal}, shutting down`);
  await service.stop();
  if (server) {
    await closeServer(server);
  }
  logger.info('Shutdown complete');
  return 0;
}

/**
 * Resolves with the name of the first shutdown signal received. The
 * listeners are then removed, so a second Ctrl+C terminates immediately.
 */
function waitForSignal(emitter) {
  return new Promise((resolve) => {
    const listeners = SHUTDOWN_SIGNALS.map((name) => {
      const listener = () => {
        for (const [signalName, fn] of listeners) {
          emitter.removeListener(signalName, fn);
        }
        resolve(name);
      };
      emitter.on(name, listener);
      return [name, listener];
    });
  });
}

/**
 * Runs {@link main} as the process entry point and exits with its code.
 *
 * @param {object} [deps] injectable for tests.
 * @param {() => Promise<number>} [deps.run]
 * @param {(code: number) => void} [deps.exit]
 * @param {{ write(chunk: string): unknown }} [deps.stderr]
 * @returns {Promise<void>}
 */
function start({ run = main, exit = process.exit, stderr = process.stderr } = {}) {
  return run().then(
    (code) => exit(code),
    (err) => {
      stderr.write(`Fatal error: ${err?.stack ?? err}\n`);
      exit(1);
    },
  );
}

if (require.main === module) {
  start();
}

module.exports = { USAGE, main, parseCliArgs, start };
