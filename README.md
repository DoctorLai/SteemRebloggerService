# Steem Reblogger Service

<!-- Build and quality -->

[![CI](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/ci.yml/badge.svg)](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/ci.yml)
[![CodeQL](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/codeql.yml/badge.svg)](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/codeql.yml)
[![Deploy documentation](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/deploy.yaml/badge.svg)](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/deploy.yaml)
[![Documentation](https://img.shields.io/badge/docs-GitHub%20Pages-1a5099?logo=githubpages&logoColor=white)](https://doctorlai.github.io/SteemRebloggerService/)
[![Version](https://img.shields.io/github/package-json/v/DoctorLai/SteemRebloggerService)](CHANGELOG.md)
[![Node.js](https://img.shields.io/badge/dynamic/json?url=https%3A%2F%2Fraw.githubusercontent.com%2FDoctorLai%2FSteemRebloggerService%2Fmain%2Fpackage.json&query=%24.engines.node&label=node&logo=node.js&logoColor=white&color=339933)](https://nodejs.org/)
[![License: MIT](https://img.shields.io/github/license/DoctorLai/SteemRebloggerService)](LICENSE)
[![Code style: Prettier](https://img.shields.io/badge/code_style-prettier-ff69b4.svg)](https://prettier.io/)
[![Docker](https://img.shields.io/badge/docker-ready-2496ED?logo=docker&logoColor=white)](docs/deployment.md)
[![Translations](https://img.shields.io/badge/i18n-25%20languages-blueviolet)](docs/translations.md)
[![Privacy policy](https://img.shields.io/badge/privacy-policy-blue)](PRIVACY.md)
[![PRs welcome](https://img.shields.io/badge/PRs-welcome-brightgreen.svg)](CONTRIBUTING.md)

<details>
<summary>Repository activity and languages</summary>

[![JavaScript](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FDoctorLai%2FSteemRebloggerService%2Fbadges%2Fjavascript.json)](.github/workflows/badges.yml)
[![Top language](https://img.shields.io/github/languages/top/DoctorLai/SteemRebloggerService)](https://github.com/DoctorLai/SteemRebloggerService)
[![Repository size](https://img.shields.io/github/repo-size/DoctorLai/SteemRebloggerService)](https://github.com/DoctorLai/SteemRebloggerService)
[![Last commit](https://img.shields.io/github/last-commit/DoctorLai/SteemRebloggerService)](https://github.com/DoctorLai/SteemRebloggerService/commits)
[![Commit activity](https://img.shields.io/github/commit-activity/m/DoctorLai/SteemRebloggerService)](https://github.com/DoctorLai/SteemRebloggerService/graphs/commit-activity)
[![Open issues](https://img.shields.io/github/issues/DoctorLai/SteemRebloggerService)](https://github.com/DoctorLai/SteemRebloggerService/issues)
[![Open pull requests](https://img.shields.io/github/issues-pr/DoctorLai/SteemRebloggerService)](https://github.com/DoctorLai/SteemRebloggerService/pulls)
[![Stars](https://img.shields.io/github/stars/DoctorLai/SteemRebloggerService)](https://github.com/DoctorLai/SteemRebloggerService)
[![Forks](https://img.shields.io/github/forks/DoctorLai/SteemRebloggerService)](https://github.com/DoctorLai/SteemRebloggerService/forks)
[![Watchers](https://img.shields.io/github/watchers/DoctorLai/SteemRebloggerService)](https://github.com/DoctorLai/SteemRebloggerService)

</details>

A bot for the [Steem](https://steem.com) blockchain that watches new posts and automatically
**reblogs (resteems)**, **upvotes** and optionally **comments on** the ones that carry your tags.

It powers [@ilovecoding](https://steemit.com/@ilovecoding), which resteems programming posts tagged
`#ilovecoding`, `#programming` or `#coding`. @ilovecoding is managed by
[@justyy](https://steemit.com/@justyy).

**📖 Documentation website: <https://doctorlai.github.io/SteemRebloggerService/>**: a tutorial,
the configuration reference and an interactive configuration generator, in 25 languages.
[Ask DeepWiki](https://deepwiki.com/DoctorLai/SteemRebloggerService) about the code.

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Quick start with Docker Compose](#quick-start-with-docker-compose)
- [Running with Node.js](#running-with-nodejs)
- [Configuration](#configuration)
- [Operations](#operations)
- [Documentation website](#documentation-website)
- [Development](#development)
- [Project layout](#project-layout)
- [Security and privacy](#security-and-privacy)
- [Support](#support)
- [Related posts](#related-posts)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Tag-based curation**: reblogs root posts that carry any of your tags, with blacklists for
  authors and tags and an optional whitelist of authors.
- **Upvotes and comments**: an optional upvote with a custom weight, plus an optional comment
  (with `{author}`, `{permlink}` and `{title}` placeholders) that the bot can upvote too.
- **Anti-spam controls**: a minimum author reputation and a daily reblog limit, so your
  followers' feeds stay clean.
- **Dry-run mode**: shows exactly what the bot would do without broadcasting anything.
- **Resilient streaming**: if polling fails or no new block arrives for 60 seconds, the bot
  switches RPC nodes and retries the first unprocessed block. After a restart it begins at the
  current head.
- **Rate-limited broadcasts**: transactions are spaced out to respect Steem's per-account limits.
- **12-factor configuration**: a JSON file, `REBLOGGER_*` environment variables, or both. The
  posting key can come from a Docker secret file.
- **Production-ready**: health and Prometheus metrics endpoints, a Docker image with a
  `HEALTHCHECK`, structured (JSON) logs and graceful shutdown.
- **Thoroughly tested**: around 200 tests with coverage thresholds, including integration tests
  that sign real transactions with steem-js over a stubbed network.

## How it works

```mermaid
flowchart LR
    A[Steem RPC node] -->|new blocks| B[Block stream]
    B -->|comment operations| C{Matches the rules?}
    C -->|no| D[Ignore]
    C -->|yes| E{Reputation and daily limit OK?}
    E -->|no| D
    E -->|yes| F[Reblog]
    F --> G[Upvote]
    G --> H[Comment]
    H --> I[Upvote own comment]
```

A post is reblogged when **all** of the following are true:

1. it is a root post (not a reply) written by someone other than the bot account;
2. it carries at least one of the configured `tags` (its category or a tag from its metadata);
3. its body does not mention the bot account, and its permlink does not start with `re-`;
4. its author is in the `whitelist` (when one is set) and not in `blacklist`, and it carries no
   tag from `blacklist_tags`;
5. its author has at least `min_reputation` (when set), and fewer than `max_reblogs_per_day`
   posts were reblogged in the last 24 hours (when set).

The reblog is then followed by an upvote (if `voting_percentage` > 0), a comment (if `comment`
is set and the author is not in `comment_blacklist`), and an upvote of that comment (if
`comment_voting_percentage` > 0). Each post is handled only once, even if it is edited.
[docs/architecture.md](docs/architecture.md) explains the design in detail.

## Quick start with Docker Compose

```bash
git clone https://github.com/DoctorLai/SteemRebloggerService.git
cd SteemRebloggerService
cp config.example.json config.json   # set your account, tags, blacklists, ...
cp .env.example .env                 # set REBLOGGER_POSTING_KEY (and REBLOGGER_DRY_RUN=true to try it out)
docker compose up -d
docker compose logs -f
```

The container runs as an unprivileged user with a read-only file system and reports its health to
Docker (`docker compose ps` shows `healthy`). See [docs/deployment.md](docs/deployment.md) for
plain Docker, Docker secrets, pm2 and systemd.

> [!TIP]
> The [configuration generator](https://doctorlai.github.io/SteemRebloggerService/#generator)
> creates a `config.json` for you, right in your browser.

## Running with Node.js

Requires [Node.js](https://nodejs.org/) 22.13 or later (24 LTS recommended).

```bash
git clone https://github.com/DoctorLai/SteemRebloggerService.git
cd SteemRebloggerService
npm ci --omit=dev
cp config.example.json config.json   # edit the account and tags
npm run check-config -- --dry-run    # validate without a posting key
npm run start:dry-run                # watch without broadcasting; stop with Ctrl+C
```

For a live run, set `REBLOGGER_POSTING_KEY` or `REBLOGGER_POSTING_KEY_FILE` in your shell, then
run `npm run check-config` and `npm start`. Unlike Docker Compose, `npm start` does not load
`.env` automatically.

To keep the bot running in the background, use [pm2](https://pm2.keymetrics.io/), as the
@ilovecoding production deployment does:

```bash
npm install --global pm2
pm2 start ecosystem.config.js
pm2 monit
```

Existing deployments started with `pm2 start reblogger.js` keep working.

![pm2 monit showing the reblogger service](SteemRebloggerService.jpg)

## Configuration

Settings are read from `config.json` (see [config.example.json](config.example.json)) and can be
overridden with `REBLOGGER_<SETTING>` environment variables, e.g. `REBLOGGER_POSTING_KEY`.
Configuration files from earlier versions keep working.

| Setting                     | Default                       | Description                                                                     |
| --------------------------- | ----------------------------- | ------------------------------------------------------------------------------- |
| `account`                   | _required_                    | The bot account, e.g. `ilovecoding`.                                            |
| `posting_key`               | _required_ (unless dry run)   | The account's **private posting key**. Prefer an environment variable.          |
| `tags`                      | _required_                    | Posts carrying any of these tags are reblogged.                                 |
| `blacklist`                 | `[]`                          | Authors that are never reblogged.                                               |
| `blacklist_tags`            | `[]`                          | Posts carrying any of these tags are never reblogged.                           |
| `whitelist`                 | `[]`                          | When not empty, only these authors are reblogged.                               |
| `min_reputation`            | `0`                           | Minimum author reputation, e.g. `25`. `0` disables the check.                   |
| `max_reblogs_per_day`       | `0`                           | Maximum reblogs per rolling 24 hours. `0` means unlimited.                      |
| `voting_percentage`         | `0`                           | Upvote weight in basis points: `500` = 5%, `10000` = 100%. `0` disables voting. |
| `comment`                   | `""`                          | Comment posted on reblogged posts, with `{author}`, `{permlink}` and `{title}`. |
| `comment_blacklist`         | `[]`                          | Authors that never receive a comment.                                           |
| `comment_voting_percentage` | `500`                         | Weight of the bot's upvote on its own comment. `0` disables it.                 |
| `interval`                  | `3`                           | Minimum number of seconds between two broadcasts.                               |
| `rpc_nodes`                 | `["https://api.steemit.com"]` | RPC endpoints, used in order with automatic failover.                           |
| `dry_run`                   | `false`                       | Log the actions instead of broadcasting them.                                   |
| `log_level`                 | `info`                        | `error`, `warn`, `info` or `debug`.                                             |
| `log_format`                | `text`                        | `text`, or `json` for log aggregation.                                          |
| `health_port`               | `0`                           | Port of the health and metrics endpoints. `0` disables them.                    |

The [configuration reference](docs/configuration.md) documents precedence rules, validation,
environment variables and secret files.

## Operations

**Command line.** `npm start -- [options]`, `node src/cli.js [options]` or, in Docker,
`docker run <image> [options]`:

```text
-c, --config <file>  configuration file (default: $REBLOGGER_CONFIG or ./config.json)
    --dry-run        log the actions that would be taken without broadcasting
    --check          validate the configuration, print it and exit
-v, --version        print the version and exit
-h, --help           print this help and exit
```

Exit codes: `0` for success (including a graceful shutdown), `1` for an invalid configuration or a
fatal error, `2` for invalid command line arguments.

**Health and metrics.** When `health_port` is set (the Docker image uses `8080`),
`GET /health` returns `200` while the bot keeps up with the blockchain and `503` when no block
has been processed for two minutes, and `GET /metrics` exposes the same data to
[Prometheus](https://prometheus.io/):

```json
{
  "status": "ok",
  "healthy": true,
  "app": "steem-reblogger-service/2.0.0",
  "account": "ilovecoding",
  "dryRun": false,
  "rpcNode": "https://api.steemit.com",
  "startedAt": "2026-12-21T17:24:57.633Z",
  "uptimeSeconds": 47,
  "lastBlock": { "number": 112384656, "processedAt": "2026-12-21T17:25:43.236Z" },
  "pendingPosts": 0,
  "pendingBroadcasts": 0,
  "reblogsLast24h": 1,
  "stats": {
    "blocks": 16,
    "matched": 1,
    "skipped": 0,
    "reblogs": 1,
    "votes": 1,
    "comments": 0,
    "failures": 0
  }
}
```

**Shutdown.** On `SIGINT` or `SIGTERM`, the bot stops reading blocks and waits up to eight
seconds for posts that are being processed. A second signal exits immediately.

## Documentation website

The [documentation website](https://doctorlai.github.io/SteemRebloggerService/) has a static HTML
page for each of its 25 languages, including [Simplified Chinese](https://doctorlai.github.io/SteemRebloggerService/zh-CN/)
and [Traditional Chinese](https://doctorlai.github.io/SteemRebloggerService/zh-TW/). Each page
includes the translated tutorial, title, description and keywords before JavaScript runs.
The site has light and dark themes and a client-side configuration generator. It keeps your
language and theme in `localStorage`, under keys prefixed with `steem-reblogger-service.`, loads
Google Analytics and Google AdSense as configured in [`site/site.config.json`](site/site.config.json)
(see [PRIVACY.md](PRIVACY.md)), and shows the version it was built from (for example
`Version: 2026-12-21 (abc1234)`).

```bash
npm run build     # validate the translations and build the site into dist/
npm run preview   # serve dist/ at http://127.0.0.1:8000/
```

The [Deploy documentation](.github/workflows/deploy.yaml) workflow publishes it from `main`.
[docs/translations.md](docs/translations.md) explains how to improve or add a translation.

## Development

```bash
npm ci          # install all dependencies
npm run check   # lint, format check, tests with coverage thresholds, site build
```

| Command                 | Description                                                                 |
| ----------------------- | --------------------------------------------------------------------------- |
| `npm test`              | Run the test suite ([Vitest](https://vitest.dev/)).                         |
| `npm run test:watch`    | Re-run the tests on every change.                                           |
| `npm run coverage`      | Enforce 90% coverage for lines, statements and functions, 85% for branches. |
| `npm run lint`          | Lint with ESLint (`npm run lint:fix` fixes what it can).                    |
| `npm run format`        | Format every file with Prettier (`npm run format:check` only checks).       |
| `npm run build`         | Build the documentation website into `dist/`.                               |
| `npm run preview`       | Serve the built website locally.                                            |
| `npm run check`         | Run lint, format check, coverage, and the site build (alias: `npm run ci`). |
| `npm run docker:build`  | Build the Docker image.                                                     |
| `npm run check-config`  | Validate `config.json` and print the effective settings.                    |
| `npm run start:dry-run` | Run the bot without broadcasting anything.                                  |

Tests run offline. Pull requests and pushes to `main` run [CI](.github/workflows/ci.yml):
linting, the site build, tests on Node.js 22, 24 and 26, a dependency audit, and a Docker build
with smoke tests. Pull requests also get a coverage report, as a comment (or, for pull requests
from forks, in the job summary). See [CONTRIBUTING.md](CONTRIBUTING.md).

## Project layout

```text
├── src/                  # the service
│   ├── cli.js            # command line entry point: arguments, startup, signals
│   ├── config.js         # loads and validates config.json and REBLOGGER_* variables
│   ├── service.js        # RebloggerService: matching posts -> reblog, vote, comment
│   ├── filters.js        # pure rules: which posts to reblog or comment on, reputation
│   ├── block-stream.js   # resilient block-by-block operation stream
│   ├── steem-client.js   # promise wrapper around steem-js with node failover and timeouts
│   ├── throttle.js       # serialises broadcasts with a minimum interval
│   ├── health-server.js  # GET /health and GET /metrics
│   ├── metrics.js        # Prometheus text format
│   ├── healthcheck.js    # probe used by the Docker HEALTHCHECK
│   ├── logger.js         # levelled text/JSON logger
│   └── utils.js          # small shared helpers
├── site/                 # documentation website (index.html, assets/, lang/*.json)
├── scripts/              # site build, local preview and badge generation
├── test/                 # unit and integration tests (Vitest)
├── docs/                 # architecture, configuration, deployment and translation guides
├── config.example.json   # example configuration
├── reblogger.js          # backwards-compatible entry point (pm2 start reblogger.js)
├── ecosystem.config.js   # pm2 process file
├── Dockerfile            # production image
└── docker-compose.yml    # one-command deployment
```

## Security and privacy

- Use the account's **posting key** only. The bot never needs the active or owner key.
- Keep keys out of version control: `config.json` and `.env` are git-ignored. Prefer
  `REBLOGGER_POSTING_KEY` or `REBLOGGER_POSTING_KEY_FILE` (Docker secrets) over the config file.
- The posting key is never logged, and `--check` redacts it. The documentation website never asks
  for it.
- The bot collects no data. The documentation website uses Google Analytics and Google AdSense:
  see [PRIVACY.md](PRIVACY.md).

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## Support

Questions, problems or ideas? [SUPPORT.md](SUPPORT.md) lists troubleshooting steps and where to
ask.

## Related posts

- [@ilovecoding - The SteemRebloggerService supports BlackList Tags and Automatic Voting](https://steemit.com/utopian-io/@justyy/ilovecoding-the-steemrebloggerservice-supports-blacklist-tags-and-automatic-voting)
- [I Love Coding - the SteemIt Reblogger Service](https://steemit.com/utopian-io/@justyy/i-love-coding-the-steemit-reblogger-service)

## Contributing

Contributions are welcome, including translations! Please read [CONTRIBUTING.md](CONTRIBUTING.md)
and our [Code of Conduct](CODE_OF_CONDUCT.md). Notable changes are listed in the
[changelog](CHANGELOG.md).

## License

[MIT](LICENSE) © 2018-2026 [@justyy](https://steemit.com/@justyy)
