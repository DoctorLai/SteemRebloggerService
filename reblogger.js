#!/usr/bin/env node
'use strict';

// Backwards-compatible entry point for existing deployments
// (`node reblogger.js`, `pm2 start reblogger.js`). The service lives in src/.
require('./src/cli').start();
