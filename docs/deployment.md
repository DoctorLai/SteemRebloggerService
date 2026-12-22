# Deployment guide

Run **exactly one instance** per bot account. Several instances would each reblog, vote on and
comment on every matching post.

- [Docker Compose](#docker-compose)
- [Docker](#docker)
- [Keeping the posting key in a Docker secret](#keeping-the-posting-key-in-a-docker-secret)
- [pm2](#pm2)
- [systemd](#systemd)
- [Health checks and metrics](#health-checks-and-metrics)
- [Logs](#logs)
- [Documentation website](#documentation-website)
- [Upgrading from version 1](#upgrading-from-version-1)
- [Releasing](#releasing)

## Docker Compose

[docker-compose.yml](../docker-compose.yml) builds the image from source and runs it with a
read-only file system, no Linux capabilities and an automatic restart policy.

```bash
cp config.example.json config.json   # edit the settings
cp .env.example .env                 # set REBLOGGER_POSTING_KEY
docker compose up -d                 # build and start
docker compose ps                    # shows "healthy" once blocks are being processed
docker compose logs -f               # follow the logs
docker compose down                  # stop and remove the container
```

`config.json` is mounted read-only at `/app/config.json`; Compose refuses to start when the file
is missing. Variables in `.env` override the file and are a good place for the posting key.
After a `git pull`, run `docker compose up -d --build` to rebuild and restart.

## Docker

Build the image (or use `ghcr.io/doctorlai/steem-reblogger-service`, which is published for
every release):

```bash
docker build -t steem-reblogger-service .
```

Run it with a mounted configuration file:

```bash
docker run -d --name steem-reblogger --restart unless-stopped \
  --init --read-only --cap-drop ALL --security-opt no-new-privileges:true \
  -v "$PWD/config.json:/app/config.json:ro" \
  -e REBLOGGER_POSTING_KEY \
  steem-reblogger-service
```

Or configure it entirely through environment variables:

```bash
docker run -d --name steem-reblogger --restart unless-stopped --init --read-only \
  -e REBLOGGER_ACCOUNT=ilovecoding \
  -e REBLOGGER_TAGS=ilovecoding,programming,coding \
  -e REBLOGGER_VOTING_PERCENTAGE=500 \
  -e REBLOGGER_POSTING_KEY \
  steem-reblogger-service
```

Arguments after the image name are passed to the command line, e.g.
`docker run --rm -v "$PWD/config.json:/app/config.json:ro" steem-reblogger-service --check`.

The image is based on `node:24-alpine`, runs as the unprivileged `node` user, contains no
package managers and stores nothing on disk.

## Keeping the posting key in a Docker secret

`REBLOGGER_POSTING_KEY_FILE` names a file that contains the posting key, which works with Docker
and Compose secrets:

```yaml
services:
  reblogger:
    build: .
    environment:
      REBLOGGER_POSTING_KEY_FILE: /run/secrets/posting_key
    secrets:
      - posting_key
    # ... the rest of docker-compose.yml

secrets:
  posting_key:
    file: ./secrets/posting_key.txt # git-ignored
```

## pm2

[pm2](https://pm2.keymetrics.io/) keeps the service running and restarts it after crashes or
reboots. This is how [@ilovecoding](https://steemit.com/@ilovecoding) runs in production.

```bash
npm ci --omit=dev
npm install --global pm2
pm2 start ecosystem.config.js   # uses ./config.json from the repository directory
pm2 save                        # remember the process list
pm2 startup                     # start pm2 (and the bot) at boot; follow the printed instructions
pm2 monit                       # live dashboard
pm2 logs steem-reblogger        # follow the logs
```

[ecosystem.config.js](../ecosystem.config.js) runs a single instance, restarts it with an
exponential backoff and leaves time for a graceful shutdown. Existing deployments that use
`pm2 start reblogger.js` keep working.

## systemd

```ini
# /etc/systemd/system/steem-reblogger.service
[Unit]
Description=Steem Reblogger Service
After=network-online.target
Wants=network-online.target

[Service]
Type=simple
User=reblogger
WorkingDirectory=/opt/SteemRebloggerService
ExecStart=/usr/bin/node src/cli.js
EnvironmentFile=/etc/steem-reblogger.env
Restart=on-failure
RestartSec=5
TimeoutStopSec=15
NoNewPrivileges=true
ProtectSystem=strict
ProtectHome=true
PrivateTmp=true

[Install]
WantedBy=multi-user.target
```

Put `REBLOGGER_POSTING_KEY=...` in `/etc/steem-reblogger.env` (readable only by root), then run
`systemctl daemon-reload && systemctl enable --now steem-reblogger` and follow the logs with
`journalctl -u steem-reblogger -f`.

## Health checks and metrics

With `health_port` set, the service answers `GET /health` (alias `/healthz`) with a JSON status
document:

| Field               | Meaning                                                                               |
| ------------------- | ------------------------------------------------------------------------------------- |
| `status`            | `ok`, `stalled` (no block processed recently) or `stopped`.                           |
| `healthy`           | `true` while running and a block was processed in the last 2 minutes.                 |
| `app`               | Name and version of the service, e.g. `steem-reblogger-service/2.0.0`.                |
| `account`, `dryRun` | The configured account and whether dry-run mode is on.                                |
| `rpcNode`           | The RPC node currently in use.                                                        |
| `startedAt`         | Start time (ISO 8601).                                                                |
| `uptimeSeconds`     | Seconds since start.                                                                  |
| `lastBlock`         | Number and processing time of the last processed block.                               |
| `pendingPosts`      | Matching posts that are still being processed.                                        |
| `pendingBroadcasts` | Transactions waiting for their turn (see `interval`).                                 |
| `reblogsLast24h`    | Reblogs in the last 24 hours (see `max_reblogs_per_day`).                             |
| `stats`             | Counters: `blocks`, `matched`, `skipped`, `reblogs`, `votes`, `comments`, `failures`. |

`matched` counts every new post that matches the rules. `skipped` counts the matching posts left
out because of `max_reblogs_per_day`, `min_reputation` or an overload (100 posts in progress).

The response code is `200` when healthy and `503` otherwise, so the endpoint can be used directly
as a liveness probe. The Docker image's `HEALTHCHECK` runs `node src/healthcheck.js`, which
queries the endpoint on `REBLOGGER_HEALTH_PORT`. A Kubernetes example:

```yaml
livenessProbe:
  httpGet:
    path: /health
    port: 8080
  initialDelaySeconds: 30
  periodSeconds: 30
```

`GET /metrics` exposes the same information in the
[Prometheus text format](https://prometheus.io/docs/instrumenting/exposition_formats/), for
example `steem_reblogger_up`, `steem_reblogger_last_block_number`, `steem_reblogger_reblogs_total`
and `steem_reblogger_failures_total`. It always answers `200`, even when the service is unhealthy.
A scrape configuration:

```yaml
scrape_configs:
  - job_name: steem-reblogger
    static_configs:
      - targets: ['steem-reblogger:8080']
```

A useful alert is `steem_reblogger_up == 0` for a few minutes.

## Logs

Logs go to stdout (info, debug) and stderr (warnings, errors). Set `log_format` to `json` for log
aggregation, and `log_level` to `debug` when troubleshooting. Typical output:

```text
2026-12-21T17:26:09.070Z INFO  Starting steem-reblogger-service/2.0.0 config=/app/config.json
2026-12-21T17:26:09.168Z INFO  Listening to the Steem blockchain as @ilovecoding tags=ilovecoding,programming,coding node=https://api.steemit.com
2026-12-21T17:26:45.099Z INFO  Found matching post @alice/hello-world tags=coding,javascript
2026-12-21T17:26:45.731Z INFO  Reblogged @alice/hello-world
2026-12-21T17:26:49.112Z INFO  Upvoted @alice/hello-world (5%)
```

The Compose file rotates logs (three files of 10 MB). With pm2, consider
[pm2-logrotate](https://github.com/keymetrics/pm2-logrotate).

## Documentation website

The [documentation website](https://doctorlai.github.io/SteemRebloggerService/) is built from
[`site/`](../site) by `npm run build` and published by the
[Deploy documentation](../.github/workflows/deploy.yaml) workflow on every push to `main`.
To enable it once, set **Settings → Pages → Build and deployment → Source** to
**GitHub Actions**. Forks can publish their own copy the same way. Set `homepage` in
[`package.json`](../package.json) to the public site URL, including its trailing slash, so
canonical and `hreflang` links and `sitemap.xml` point to the right deployment.

Crawlers only read `robots.txt` at the root of a domain. To have the sitemap found, list
`https://doctorlai.github.io/SteemRebloggerService/sitemap.xml` in the `robots.txt` of
doctorlai.github.io, or submit it in
[Google Search Console](https://search.google.com/search-console).

The website loads Google Analytics, through the shared tag `https://doctorlai.github.io/ga.js`, and
Google AdSense. Both are configured in [`site/site.config.json`](../site/site.config.json): set
`analytics.enabled` or `adsense.enabled` to `false` to remove a tag, or change `analytics.src` (an
`https` URL) or `adsense.client` (`ca-pub-` followed by 16 digits). `npm run build` validates the
file, and the privacy answer of the website follows these settings. Forks should disable both or
use their own IDs.

The [Badges](../.github/workflows/badges.yml) workflow keeps the data of the dynamic JavaScript
badge in the `badges` branch, because `main` is protected. It needs no setup: the branch is
created on its first run.

## Upgrading from version 1

Version 2 is a drop-in replacement for the original `reblogger.js`:

1. `git pull`, then `npm ci --omit=dev` (Node.js 22.13 or later is required).
2. Keep your `config.json`: all existing settings are still supported. Optionally move the posting
   key into `REBLOGGER_POSTING_KEY`, and remove dead RPC nodes. Most nodes from the old example
   configuration are offline, so compare with [config.example.json](../config.example.json).
3. Run `npm run check-config`, then restart (`pm2 restart all`, or switch to
   `pm2 start ecosystem.config.js`).

Behaviour changes are listed in the [changelog](../CHANGELOG.md#200---2026-12-21). The most
visible ones: the `interval` setting now spaces out broadcasts, comments are also posted when
voting is disabled, and the stream recovers from RPC errors instead of stopping.

## Releasing

Maintainers publish a release by updating the version and changelog, then pushing a tag:

```bash
npm version 2.1.0 --no-git-tag-version   # updates package.json and package-lock.json
# move the "Unreleased" changelog entries under a new "2.1.0" heading, then commit
git tag v2.1.0
git push origin main v2.1.0
```

The [Release workflow](../.github/workflows/release.yml) runs the full CI and then publishes a
multi-architecture image (`linux/amd64`, `linux/arm64`) to
`ghcr.io/doctorlai/steem-reblogger-service` with the tags `2.1.0`, `2.1`, `2` and `latest`.
