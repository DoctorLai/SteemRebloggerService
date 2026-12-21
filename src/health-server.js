'use strict';

const http = require('node:http');
const { silentLogger } = require('./logger');
const { METRICS_CONTENT_TYPE, formatMetrics } = require('./metrics');

const HEALTH_PATHS = new Set(['/health', '/healthz']);
const METRICS_PATH = '/metrics';
const JSON_CONTENT_TYPE = 'application/json; charset=utf-8';

/**
 * Creates an HTTP server for monitoring:
 *
 * - `GET /health` (alias `/healthz`) responds with the service status as
 *   JSON, using status code 200 when healthy and 503 otherwise, so it works
 *   directly as a liveness probe;
 * - `GET /metrics` exposes the same data in the Prometheus text format.
 *
 * @param {object} options
 * @param {() => { healthy: boolean }} options.getStatus
 * @param {import('./logger').Logger} [options.logger]
 * @returns {http.Server}
 */
function createHealthServer({ getStatus, logger = silentLogger }) {
  return http.createServer((req, res) => {
    let pathname;
    try {
      // Throws for request targets such as `//`, which must not crash the bot.
      ({ pathname } = new URL(req.url ?? '/', 'http://localhost'));
    } catch {
      sendJson(res, 400, { error: 'Bad Request' });
      return;
    }
    const isHealth = HEALTH_PATHS.has(pathname);
    if (!isHealth && pathname !== METRICS_PATH) {
      sendJson(res, 404, { error: 'Not Found' });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }
    let response;
    try {
      const status = getStatus();
      response = isHealth
        ? [status.healthy ? 200 : 503, JSON_CONTENT_TYPE, JSON.stringify(status)]
        : [200, METRICS_CONTENT_TYPE, formatMetrics(status)];
    } catch (err) {
      logger.error('Failed to compute the service status', { err });
      sendJson(res, 500, { error: 'Internal Server Error' });
      return;
    }
    send(res, ...response, req.method === 'HEAD');
  });
}

function sendJson(res, statusCode, body, headersOnly = false) {
  send(res, statusCode, JSON_CONTENT_TYPE, JSON.stringify(body), headersOnly);
}

function send(res, statusCode, contentType, payload, headersOnly) {
  res.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    'Content-Type': contentType,
  });
  res.end(headersOnly ? undefined : payload);
}

/**
 * @param {http.Server} server
 * @param {number} port
 * @param {string} [host] defaults to all interfaces.
 * @returns {Promise<void>}
 */
function listen(server, port, host) {
  return new Promise((resolve, reject) => {
    const onError = (err) => reject(err);
    server.once('error', onError);
    server.listen(port, host, () => {
      server.removeListener('error', onError);
      resolve();
    });
  });
}

/**
 * @param {http.Server} server
 * @returns {Promise<void>}
 */
function closeServer(server) {
  return new Promise((resolve, reject) => {
    server.close((err) => (err ? reject(err) : resolve()));
    server.closeAllConnections();
  });
}

module.exports = { closeServer, createHealthServer, listen };
