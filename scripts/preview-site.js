#!/usr/bin/env node
'use strict';

// Serves the built documentation site (dist/) for local previews:
// `npm run build && npm run preview`.

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');

const DEFAULT_PORT = 8000;
const CONTENT_TYPES = Object.freeze({
  '.css': 'text/css; charset=utf-8',
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.xml': 'application/xml; charset=utf-8',
});

/**
 * Creates a static file server for `root`. Requests outside of `root` are
 * rejected, and directories are served through their `index.html`.
 *
 * @param {string} root
 * @returns {http.Server}
 */
function createPreviewServer(root) {
  const base = path.resolve(root);
  return http.createServer((req, res) => {
    let pathname = null;
    try {
      pathname = decodeURIComponent(new URL(req.url ?? '/', 'http://localhost').pathname);
    } catch {
      // Malformed percent-encoding: answered below.
    }
    // fs throws synchronously on NUL bytes, which would crash the server.
    if (pathname === null || pathname.includes('\0')) {
      res.writeHead(400).end('Bad Request');
      return;
    }
    if (pathname.endsWith('/')) {
      pathname += 'index.html';
    }
    const file = path.resolve(base, `.${pathname}`);
    if (!file.startsWith(`${base}${path.sep}`)) {
      res.writeHead(403).end('Forbidden');
      return;
    }
    fs.readFile(file, (err, data) => {
      if (err) {
        res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' }).end('Not Found');
        return;
      }
      res
        .writeHead(200, {
          'Content-Type': CONTENT_TYPES[path.extname(file)] ?? 'application/octet-stream',
        })
        .end(data);
    });
  });
}

if (require.main === module) {
  const root = path.join(__dirname, '..', 'dist');
  if (!fs.existsSync(path.join(root, 'index.html'))) {
    process.stderr.write('dist/ is empty: run `npm run build` first.\n');
    process.exitCode = 1;
  } else {
    const port = Number(process.env.PORT) || DEFAULT_PORT;
    createPreviewServer(root).listen(port, '127.0.0.1', () => {
      process.stdout.write(`Previewing dist/ at http://127.0.0.1:${port}/ (Ctrl+C to stop)\n`);
    });
  }
}

module.exports = { createPreviewServer };
