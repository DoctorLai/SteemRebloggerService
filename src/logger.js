'use strict';

/** Supported log levels, from most to least severe. */
const LOG_LEVELS = Object.freeze(['error', 'warn', 'info', 'debug']);

/** Supported output formats. */
const LOG_FORMATS = Object.freeze(['text', 'json']);

const SEVERITY = Object.freeze(
  Object.fromEntries(LOG_LEVELS.map((level, index) => [level, index])),
);

/**
 * @typedef {object} Logger
 * @property {string} level
 * @property {(message: string, fields?: Record<string, unknown>) => void} error
 * @property {(message: string, fields?: Record<string, unknown>) => void} warn
 * @property {(message: string, fields?: Record<string, unknown>) => void} info
 * @property {(message: string, fields?: Record<string, unknown>) => void} debug
 */

/**
 * Creates a small structured logger.
 *
 * `error` and `warn` lines go to stderr, everything else to stdout. Pass an
 * `err` field to attach an error: text output shows its message (and the
 * stack trace at `debug` level), JSON output always includes the stack.
 *
 * @param {object} [options]
 * @param {string} [options.level] minimum level to emit.
 * @param {string} [options.format] `text` (human friendly) or `json` (one object per line).
 * @param {{ write(chunk: string): unknown }} [options.stdout]
 * @param {{ write(chunk: string): unknown }} [options.stderr]
 * @param {() => Date} [options.clock]
 * @returns {Logger}
 */
function createLogger({
  level = 'info',
  format = 'text',
  stdout = process.stdout,
  stderr = process.stderr,
  clock = () => new Date(),
} = {}) {
  if (!LOG_LEVELS.includes(level)) {
    throw new TypeError(`Unknown log level "${level}"`);
  }
  if (!LOG_FORMATS.includes(format)) {
    throw new TypeError(`Unknown log format "${format}"`);
  }
  const threshold = SEVERITY[level];
  const verbose = level === 'debug';

  const write = (lineLevel, message, fields = {}) => {
    if (SEVERITY[lineLevel] > threshold) {
      return;
    }
    const { err, ...context } = fields;
    const time = clock().toISOString();
    const line =
      format === 'json'
        ? formatJson(time, lineLevel, message, context, err)
        : formatText(time, lineLevel, message, context, err, verbose);
    const stream = SEVERITY[lineLevel] <= SEVERITY.warn ? stderr : stdout;
    stream.write(`${line}\n`);
  };

  return Object.freeze({
    level,
    error: (message, fields) => write('error', message, fields),
    warn: (message, fields) => write('warn', message, fields),
    info: (message, fields) => write('info', message, fields),
    debug: (message, fields) => write('debug', message, fields),
  });
}

/** A logger that discards everything; the default for library classes. */
const silentLogger = Object.freeze({
  level: 'error',
  error() {},
  warn() {},
  info() {},
  debug() {},
});

function formatJson(time, level, message, context, err) {
  const entry = { time, level, msg: message };
  for (const [key, value] of Object.entries(context)) {
    if (!(key in entry)) {
      entry[key] = value;
    }
  }
  if (err !== undefined) {
    entry.err = serializeError(err);
  }
  return JSON.stringify(entry);
}

function formatText(time, level, message, context, err, verbose) {
  const parts = [`${time} ${level.toUpperCase().padEnd(5)} ${message}`];
  for (const [key, value] of Object.entries(context)) {
    if (value !== undefined) {
      parts.push(`${key}=${formatValue(value)}`);
    }
  }
  if (err !== undefined) {
    parts.push(`error=${formatValue(err instanceof Error ? err.message : String(err))}`);
  }
  const line = parts.join(' ');
  return verbose && err instanceof Error && err.stack ? `${line}\n${err.stack}` : line;
}

function formatValue(value) {
  if (typeof value === 'string') {
    return /^[^\s"=]+$/.test(value) ? value : JSON.stringify(value);
  }
  return JSON.stringify(value);
}

function serializeError(err) {
  if (err instanceof Error) {
    return {
      name: err.name,
      message: err.message,
      ...(err.code === undefined ? {} : { code: err.code }),
      stack: err.stack,
    };
  }
  return { message: String(err) };
}

module.exports = { LOG_FORMATS, LOG_LEVELS, createLogger, silentLogger };
