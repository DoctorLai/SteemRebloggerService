# Steem Reblogger Service

[![CI](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/ci.yml/badge.svg)](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/ci.yml)
[![CodeQL](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/codeql.yml/badge.svg)](https://github.com/DoctorLai/SteemRebloggerService/actions/workflows/codeql.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Node.js](https://img.shields.io/badge/node-%3E%3D22-brightgreen.svg)](https://nodejs.org/)

A bot for the [Steem](https://steem.com) blockchain that watches new posts and automatically
**reblogs (resteems)**, **upvotes** and optionally **comments on** the ones that carry your tags.

It powers [@ilovecoding](https://steemit.com/@ilovecoding), which resteems programming posts tagged
`#ilovecoding`, `#programming` or `#coding`. @ilovecoding is managed by
[@justyy](https://steemit.com/@justyy).

## Contents

- [Features](#features)
- [How it works](#how-it-works)
- [Quick start with Docker Compose](#quick-start-with-docker-compose)
- [Running with Node.js](#running-with-nodejs)
- [Configuration](#configuration)
- [Operations](#operations)
- [Development](#development)
- [Project layout](#project-layout)
- [Security](#security)
- [Related posts](#related-posts)
- [Contributing](#contributing)
- [License](#license)

## Features

- **Tag-based curation**: reblogs root posts that carry any of your tags, with blacklists for
  authors and tags.
- **Upvotes and comments**: optional upvote with a custom weight, plus an optional comment
  that the bot can upvote too.
- **Dry-run mode**: shows exactly what the bot would do without broadcasting anything.
- **Resilient streaming**: automatic RPC node failover with exponential backoff. After an outage,
  streaming resumes from the last processed block, so no posts are missed.
- **Rate-limited broadcasts**: transactions are spaced out to respect Steem's per-account limits.
- **12-factor configuration**: a JSON file, `REBLOGGER_*` environment variables, or both. The
  posting key can come from a Docker secret file.
- **Production-ready**: health endpoint, Docker image with a `HEALTHCHECK`, structured (JSON)
  logs and graceful shutdown.
- **Thoroughly tested**: 140+ tests and 99% line coverage, including integration tests that sign
  real transactions with steem-js over a stubbed network.

## How it works

```mermaid
flowchart LR
    A[Steem RPC node] -->|new blocks| B[Block stream]
    B -->|comment operations| C{Matches the rules?}
    C -->|no| D[Ignore]
    C -->|yes| E[Reblog]
    E --> F[Upvote]
    F --> G[Comment]
    G --> H[Upvote own comment]
```

A post is reblogged when **all** of the following are true:

1. it is a root post (not a reply) written by someone other than the bot account;
2. it carries at least one of the configured `tags` (its category or a tag from its metadata);
3. its body does not mention the bot account, and its permlink does not start with `re-`;
4. its author is not in `blacklist` and it carries no tag from `blacklist_tags`.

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

## Running with Node.js

Requires [Node.js](https://nodejs.org/) 22 or later.

```bash
git clone https://github.com/DoctorLai/SteemRebloggerService.git
cd SteemRebloggerService
npm ci --omit=dev
cp config.example.json config.json   # edit it; config.json is git-ignored
npm run check-config                 # validate the configuration
npm run start:dry-run                # watch what the bot would do, without broadcasting
npm start                            # run it for real
```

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
| `voting_percentage`         | `0`                           | Upvote weight in basis points: `500` = 5%, `10000` = 100%. `0` disables voting. |
| `comment`                   | `""`                          | Comment posted on reblogged posts (Markdown). Empty disables comments.          |
| `comment_blacklist`         | `[]`                          | Authors that never receive a comment.                                           |
| `comment_voting_percentage` | `500`                         | Weight of the bot's upvote on its own comment. `0` disables it.                 |
| `interval`                  | `3`                           | Minimum number of seconds between two broadcasts.                               |
| `rpc_nodes`                 | `["https://api.steemit.com"]` | RPC endpoints, used in order with automatic failover.                           |
| `dry_run`                   | `false`                       | Log the actions instead of broadcasting them.                                   |
| `log_level`                 | `info`                        | `error`, `warn`, `info` or `debug`.                                             |
| `log_format`                | `text`                        | `text`, or `json` for log aggregation.                                          |
| `health_port`               | `0`                           | Port of the HTTP health endpoint. `0` disables it.                              |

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

**Health endpoint.** When `health_port` is set (the Docker image uses `8080`),
`GET /health` returns `200` while the bot keeps up with the blockchain and `503` when no block
has been processed for two minutes:

```json
{
  "status": "ok",
  "healthy": true,
  "account": "ilovecoding",
  "dryRun": false,
  "rpcNode": "https://api.steemit.com",
  "startedAt": "2026-12-21T17:24:57.633Z",
  "uptimeSeconds": 47,
  "lastBlock": { "number": 112384656, "processedAt": "2026-12-21T17:25:43.236Z" },
  "pendingPosts": 0,
  "pendingBroadcasts": 0,
  "stats": { "blocks": 16, "matched": 1, "reblogs": 1, "votes": 1, "comments": 0, "failures": 0 }
}
```

**Shutdown.** On `SIGINT` or `SIGTERM`, the bot stops reading blocks and waits up to eight
seconds for posts that are being processed. A second signal exits immediately.

## Development

```bash
npm ci                  # install all dependencies
npm test                # run the test suite
npm run test:coverage   # run the tests with coverage thresholds; writes coverage/lcov.info
npm run lint            # ESLint
npm run format          # format all files with Prettier
npm run validate        # lint, format check and tests with coverage, as in CI
```

Tests use Node's built-in test runner and never touch the network. Every push and pull request
runs [CI](.github/workflows/ci.yml): linting, tests on Node.js 22, 24 and 26, a dependency
audit, and a Docker build with smoke tests. See [CONTRIBUTING.md](CONTRIBUTING.md).

## Project layout

```text
├── src/
│   ├── cli.js            # command line entry point: arguments, startup, signals
│   ├── config.js         # loads and validates config.json and REBLOGGER_* variables
│   ├── service.js        # RebloggerService: matching posts -> reblog, vote, comment
│   ├── filters.js        # pure rules deciding which posts to reblog or comment on
│   ├── block-stream.js   # resilient block-by-block operation stream
│   ├── steem-client.js   # promise wrapper around steem-js with node failover and timeouts
│   ├── throttle.js       # serialises broadcasts with a minimum interval
│   ├── health-server.js  # GET /health endpoint
│   ├── healthcheck.js    # probe used by the Docker HEALTHCHECK
│   ├── logger.js         # levelled text/JSON logger
│   └── utils.js          # small shared helpers
├── test/                 # unit and integration tests (node:test)
├── docs/                 # architecture, configuration and deployment guides
├── config.example.json   # example configuration
├── reblogger.js          # backwards-compatible entry point (pm2 start reblogger.js)
├── ecosystem.config.js   # pm2 process file
├── Dockerfile            # production image
└── docker-compose.yml    # one-command deployment
```

## Security

- Use the account's **posting key** only. The bot never needs the active or owner key.
- Keep keys out of version control: `config.json` and `.env` are git-ignored. Prefer
  `REBLOGGER_POSTING_KEY` or `REBLOGGER_POSTING_KEY_FILE` (Docker secrets) over the config file.
- The posting key is never logged, and `--check` redacts it.

Please report vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## Related posts

- [@ilovecoding - The SteemRebloggerService supports BlackList Tags and Automatic Voting](https://steemit.com/utopian-io/@justyy/ilovecoding-the-steemrebloggerservice-supports-blacklist-tags-and-automatic-voting)
- [I Love Coding - the SteemIt Reblogger Service](https://steemit.com/utopian-io/@justyy/i-love-coding-the-steemit-reblogger-service)

## Contributing

Contributions are welcome! Please read [CONTRIBUTING.md](CONTRIBUTING.md) and our
[Code of Conduct](CODE_OF_CONDUCT.md). Notable changes are listed in the [changelog](CHANGELOG.md).

## License

[MIT](LICENSE) © 2018-2026 [@justyy](https://steemit.com/@justyy)
