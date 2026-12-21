'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const http = require('node:http');
const path = require('node:path');
const { promisify } = require('node:util');
const { closeServer, createHealthServer, listen } = require('../src/health-server');
const { probe } = require('../src/healthcheck');
const { createRecordingLogger, getFreePort, makeStatus } = require('./helpers');

const HEALTHCHECK_SCRIPT = path.join(__dirname, '..', 'src', 'healthcheck.js');

describe('health server', () => {
  const logger = createRecordingLogger();
  let server;
  let baseUrl;
  let status;

  beforeAll(async () => {
    server = createHealthServer({
      logger,
      getStatus: () => {
        if (status instanceof Error) {
          throw status;
        }
        return status;
      },
    });
    await listen(server, 0, '127.0.0.1');
    baseUrl = `http://127.0.0.1:${server.address().port}`;
  });

  afterAll(() => closeServer(server));

  it('responds 200 with the status when healthy', async () => {
    status = { healthy: true, status: 'ok', lastBlock: { number: 100 } };
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'application/json; charset=utf-8');
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), status);
  });

  it('responds 503 when unhealthy', async () => {
    status = { healthy: false, status: 'stalled' };
    const response = await fetch(`${baseUrl}/healthz`);
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), status);
  });

  it('answers HEAD requests without a body', async () => {
    status = { healthy: true };
    const response = await fetch(`${baseUrl}/health`, { method: 'HEAD' });
    assert.equal(response.status, 200);
    assert.equal(await response.text(), '');
  });

  it('rejects other methods', async () => {
    const response = await fetch(`${baseUrl}/health`, { method: 'POST' });
    assert.equal(response.status, 405);
    assert.equal(response.headers.get('allow'), 'GET, HEAD');
  });

  it('responds 404 to unknown paths', async () => {
    const response = await fetch(`${baseUrl}/status`);
    assert.equal(response.status, 404);
  });

  it('responds 400 to malformed request targets instead of crashing', async () => {
    const statusCode = await new Promise((resolve, reject) => {
      http
        .get({ host: '127.0.0.1', port: server.address().port, path: '//' }, (response) => {
          response.resume();
          resolve(response.statusCode);
        })
        .on('error', reject);
    });
    assert.equal(statusCode, 400);
    status = { healthy: true };
    assert.equal((await fetch(`${baseUrl}/health`)).status, 200);
  });

  it('responds 500 when the status cannot be computed', async () => {
    status = new Error('boom');
    const response = await fetch(`${baseUrl}/health`);
    assert.equal(response.status, 500);
    assert.equal(logger.entries.at(-1).message, 'Failed to compute the service status');
  });

  it('serves Prometheus metrics, even when unhealthy', async () => {
    status = makeStatus({ healthy: false });
    const response = await fetch(`${baseUrl}/metrics`);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-type'), 'text/plain; version=0.0.4; charset=utf-8');
    assert.match(await response.text(), /^steem_reblogger_up 0$/m);
  });

  it('responds 500 instead of crashing when the metrics cannot be rendered', async () => {
    status = { healthy: true };
    const response = await fetch(`${baseUrl}/metrics`);
    assert.equal(response.status, 500);
    assert.equal((await fetch(`${baseUrl}/health`)).status, 200, 'the server keeps running');
  });

  it('fails to listen on a port that is already in use', async () => {
    const other = createHealthServer({ getStatus: () => ({ healthy: true }) });
    await assert.rejects(listen(other, server.address().port, '127.0.0.1'), { code: 'EADDRINUSE' });
  });
});

describe('healthcheck probe', () => {
  let server;
  let healthy = true;
  let env;

  beforeAll(async () => {
    server = createHealthServer({ getStatus: () => ({ healthy }) });
    await listen(server, 0, '127.0.0.1');
    env = { REBLOGGER_HEALTH_PORT: String(server.address().port) };
  });

  afterAll(() => closeServer(server));

  it('returns 0 when the service is healthy and 1 otherwise', async () => {
    healthy = true;
    assert.equal(await probe(env), 0);
    healthy = false;
    assert.equal(await probe(env), 1);
  });

  it('returns 1 when nothing is listening', async () => {
    assert.equal(await probe({ REBLOGGER_HEALTH_PORT: String(await getFreePort()) }), 1);
  });

  it('sets the process exit code when run as a script', async () => {
    healthy = true;
    await promisify(execFile)(process.execPath, [HEALTHCHECK_SCRIPT], {
      env: { ...process.env, ...env },
    });
    healthy = false;
    await assert.rejects(
      promisify(execFile)(process.execPath, [HEALTHCHECK_SCRIPT], {
        env: { ...process.env, ...env },
      }),
      { code: 1 },
    );
  });
});
