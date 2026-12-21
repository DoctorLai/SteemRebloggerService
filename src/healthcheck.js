#!/usr/bin/env node
'use strict';

// Liveness probe used by the Docker HEALTHCHECK: exits with 0 when the
// service's health endpoint reports healthy, 1 otherwise.

const DEFAULT_PORT = 8080;
const TIMEOUT_MS = 4_000;

/**
 * @param {Record<string, string | undefined>} [env]
 * @returns {Promise<number>} the exit code.
 */
async function probe(env = process.env) {
  const port = Number(env.REBLOGGER_HEALTH_PORT) || DEFAULT_PORT;
  try {
    const response = await fetch(`http://127.0.0.1:${port}/health`, {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    return response.ok ? 0 : 1;
  } catch {
    return 1;
  }
}

if (require.main === module) {
  probe().then((code) => {
    process.exitCode = code;
  });
}

module.exports = { probe };
