'use strict';

// pm2 process file: `pm2 start ecosystem.config.js` (see docs/deployment.md).
module.exports = {
  apps: [
    {
      name: 'steem-reblogger',
      script: 'src/cli.js',
      cwd: __dirname,
      // Run exactly one instance: several instances would reblog every post several times.
      exec_mode: 'fork',
      instances: 1,
      autorestart: true,
      exp_backoff_restart_delay: 1000,
      // Leave time for the graceful shutdown (pm2 sends SIGINT first).
      kill_timeout: 15000,
      env: {
        NODE_ENV: 'production',
      },
    },
  ],
};
