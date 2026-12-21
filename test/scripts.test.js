'use strict';

const assert = require('node:assert/strict');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { promisify } = require('node:util');
const { languageBadge } = require('../scripts/language-badge');
const { createPreviewServer } = require('../scripts/preview-site');
const { closeServer, listen } = require('../src/health-server');

const execFileAsync = promisify(execFile);

/** Sends a raw request, so that paths are not normalised like fetch() does. */
function rawGet(port, requestPath) {
  return new Promise((resolve, reject) => {
    http
      .get({ host: '127.0.0.1', port, path: requestPath }, (res) => {
        let body = '';
        res.setEncoding('utf8');
        res.on('data', (chunk) => (body += chunk));
        res.on('end', () =>
          resolve({ status: res.statusCode, type: res.headers['content-type'], body }),
        );
      })
      .on('error', reject);
  });
}

describe('preview server', () => {
  let root;
  let server;
  let port;

  beforeAll(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'reblogger-preview-'));
    fs.mkdirSync(path.join(root, 'lang'));
    fs.writeFileSync(path.join(root, 'index.html'), '<h1>Docs</h1>');
    fs.writeFileSync(path.join(root, 'lang', 'en.json'), '{}');
    fs.writeFileSync(path.join(root, 'data.bin'), 'x');
    server = createPreviewServer(root);
    await listen(server, 0, '127.0.0.1');
    port = server.address().port;
  });

  afterAll(async () => {
    await closeServer(server);
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('serves index.html for directories and files with their content type', async () => {
    assert.deepEqual(await rawGet(port, '/'), {
      status: 200,
      type: 'text/html; charset=utf-8',
      body: '<h1>Docs</h1>',
    });
    assert.equal((await rawGet(port, '/lang/en.json')).type, 'application/json; charset=utf-8');
    assert.equal((await rawGet(port, '/data.bin')).type, 'application/octet-stream');
  });

  it('responds 404 to missing files', async () => {
    assert.equal((await rawGet(port, '/missing.html')).status, 404);
  });

  it('refuses paths outside of the root', async () => {
    assert.equal((await rawGet(port, '/..%2Fpackage.json')).status, 403);
  });

  it('rejects malformed paths', async () => {
    assert.equal((await rawGet(port, '/%E0%A4%A')).status, 400);
    assert.equal((await rawGet(port, '/%00')).status, 400);
    assert.equal((await rawGet(port, '/index.html')).status, 200);
  });
});

describe('languageBadge', () => {
  it('reports the share of JavaScript as a shields.io endpoint badge', () => {
    assert.deepEqual(languageBadge({ JavaScript: 900, HTML: 75, CSS: 25 }), {
      schemaVersion: 1,
      label: 'JavaScript',
      message: '90.0%',
      color: 'f1e05a',
      namedLogo: 'javascript',
    });
  });

  it('supports other languages and repositories without code', () => {
    assert.equal(languageBadge({ JavaScript: 2, CSS: 1 }, 'CSS').message, '33.3%');
    assert.equal(languageBadge({}).message, '0.0%');
  });

  it('works as a command line tool, as used by the Badges workflow', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reblogger-badge-'));
    const script = path.join(__dirname, '..', 'scripts', 'language-badge.js');
    try {
      const file = path.join(dir, 'languages.json');
      fs.writeFileSync(file, JSON.stringify({ JavaScript: 3, HTML: 1 }));
      const { stdout } = await execFileAsync(process.execPath, [script, file]);
      assert.equal(JSON.parse(stdout).message, '75.0%');
      await assert.rejects(execFileAsync(process.execPath, [script, path.join(dir, 'missing')]), {
        code: 1,
      });
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});
