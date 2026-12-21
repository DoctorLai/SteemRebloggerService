'use strict';

const http = require('node:http');
const { silentLogger } = require('./logger');

const HEALTH_PATHS = new Set(['/health', '/healthz']);

/**
 * Creates an HTTP server exposing `GET /health` (alias `/healthz`).
 * It responds with the service status as JSON, using status code 200 when
 * healthy and 503 otherwise, so it works directly as a liveness probe.
 *
 * @param {object} options
 * @param {() => { healthy: boolean }} options.getStatus
 * @param {import('./logger').Logger} [options.logger]
 * @returns {http.Server}
 */
function createHealthServer({ getStatus, logger = silentLogger }) {
  return http.createServer((req, res) => {
    const { pathname } = new URL(req.url ?? '/', 'http://localhost');
    if (!HEALTH_PATHS.has(pathname)) {
      sendJson(res, 404, { error: 'Not Found' });
      return;
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.setHeader('Allow', 'GET, HEAD');
      sendJson(res, 405, { error: 'Method Not Allowed' });
      return;
    }
    let status;
    try {
      status = getStatus();
    } catch (err) {
      logger.error('Failed to compute health status', { err });
      sendJson(res, 500, { error: 'Internal Server Error' });
      return;
    }
    sendJson(res, status.healthy ? 200 : 503, status, req.method === 'HEAD');
  });
}

function sendJson(res, statusCode, body, headersOnly = false) {
  const payload = JSON.stringify(body);
  res.writeHead(statusCode, {
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(payload),
    'Content-Type': 'application/json; charset=utf-8',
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
