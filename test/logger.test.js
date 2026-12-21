'use strict';

const assert = require('node:assert/strict');
const { describe, it } = require('node:test');
const { createLogger } = require('../src/logger');
const { createSink } = require('./helpers');

const FIXED_TIME = new Date('2026-12-21T10:00:00.000Z');

function setup(options = {}) {
  const stdout = createSink();
  const stderr = createSink();
  const logger = createLogger({ stdout, stderr, clock: () => FIXED_TIME, ...options });
  return { logger, stdout, stderr };
}

describe('createLogger', () => {
  it('writes info and debug to stdout, warnings and errors to stderr', () => {
    const { logger, stdout, stderr } = setup({ level: 'debug' });
    logger.debug('d');
    logger.info('i');
    logger.warn('w');
    logger.error('e');
    assert.equal(
      stdout.text,
      '2026-12-21T10:00:00.000Z DEBUG d\n2026-12-21T10:00:00.000Z INFO  i\n',
    );
    assert.equal(
      stderr.text,
      '2026-12-21T10:00:00.000Z WARN  w\n2026-12-21T10:00:00.000Z ERROR e\n',
    );
  });

  it('drops messages below the configured level', () => {
    const { logger, stdout, stderr } = setup({ level: 'warn' });
    logger.info('hidden');
    logger.debug('hidden');
    logger.warn('shown');
    assert.equal(stdout.text, '');
    assert.match(stderr.text, /shown/);
  });

  it('appends fields as key=value pairs, quoting when needed', () => {
    const { logger, stdout } = setup();
    logger.info('Matched', {
      post: '@alice/hello',
      title: 'two words',
      weight: 500,
      tags: ['a', 'b'],
      skipped: undefined,
    });
    assert.equal(
      stdout.text,
      '2026-12-21T10:00:00.000Z INFO  Matched post=@alice/hello title="two words" weight=500 tags=["a","b"]\n',
    );
  });

  it('shows only the error message unless the level is debug', () => {
    const { logger, stderr } = setup();
    logger.error('Broadcast failed', { err: new Error('boom') });
    assert.equal(stderr.text, '2026-12-21T10:00:00.000Z ERROR Broadcast failed error=boom\n');
  });

  it('adds stack traces at debug level', () => {
    const { logger, stderr } = setup({ level: 'debug' });
    logger.error('Broadcast failed', { err: new Error('boom') });
    assert.match(stderr.text, /error=boom\nError: boom\n\s+at /);
  });

  it('accepts non-Error values as errors', () => {
    const { logger, stderr } = setup();
    logger.warn('Odd failure', { err: 'plain string' });
    assert.match(stderr.text, /error="plain string"\n$/);
  });

  it('emits one JSON object per line in json format', () => {
    const { logger, stdout, stderr } = setup({ format: 'json' });
    logger.info('Reblogged', { post: '@alice/hello', level: 'ignored' });
    const error = Object.assign(new Error('nope'), { code: 'ECONNRESET' });
    logger.error('Failed', { err: error });
    logger.warn('Odd', { err: 42 });

    assert.deepEqual(JSON.parse(stdout.text), {
      time: '2026-12-21T10:00:00.000Z',
      level: 'info',
      msg: 'Reblogged',
      post: '@alice/hello',
    });
    const [failed, odd] = stderr.text.trim().split('\n').map(JSON.parse);
    assert.equal(failed.err.message, 'nope');
    assert.equal(failed.err.code, 'ECONNRESET');
    assert.match(failed.err.stack, /^Error: nope/);
    assert.deepEqual(odd.err, { message: '42' });
  });

  it('rejects unknown levels and formats', () => {
    assert.throws(() => createLogger({ level: 'verbose' }), /Unknown log level "verbose"/);
    assert.throws(() => createLogger({ format: 'xml' }), /Unknown log format "xml"/);
  });
});
