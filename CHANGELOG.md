# Changelog

All notable changes to this project are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project
adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Changed

- Each documentation language now has a static URL with translated HTML, search metadata and
  links to the other languages. Existing `?lang=` links still work in the browser.
- The website has a `sitemap.xml`, and its AdSense notice links to Google's ad settings. The
  privacy policy also covers the ad cookies of other vendors.
- Replaced the broken DeepWiki badge in the README with a text link, and folded the repository
  activity badges.

### Fixed

- The block stream now switches RPC nodes after 60 seconds without a new block.
- The monitoring server returns HTTP 400 for malformed request targets instead of crashing.
- The configuration generator drops empty tags and hides the JSON preview while a field is invalid.
- A slow translation download no longer overrides a more recent language choice.
- The website no longer scrolls sideways on narrow screens.

## [2.0.0] - 2026-12-21

A complete refactor into a tested, documented and containerised service, with a multilingual
documentation website. Existing `config.json` files keep working, and so does
`pm2 start reblogger.js`.

### Added

- Modular code base under `src/`, with JSDoc on every public function.
- Test suite based on Vitest: about 200 tests with enforced coverage thresholds, including
  integration tests that sign real transactions with steem-js over a stubbed network.
- Configuration validation that reports every problem at once with a clear message.
- `REBLOGGER_*` environment variables for every setting, `REBLOGGER_CONFIG` to choose the
  configuration file and `REBLOGGER_POSTING_KEY_FILE` for Docker secrets.
- New settings: `whitelist`, `min_reputation`, `max_reblogs_per_day`,
  `comment_voting_percentage`, `dry_run`, `log_level`, `log_format` and `health_port`.
- Comment placeholders: `{author}`, `{permlink}` and `{title}`.
- Command line options `--config`, `--dry-run`, `--check`, `--version` and `--help`.
- Dry-run mode, which logs the intended actions instead of broadcasting them.
- HTTP health endpoint (`GET /health`), Prometheus metrics (`GET /metrics`) and a Docker
  `HEALTHCHECK`.
- Graceful shutdown on `SIGINT` and `SIGTERM`.
- `Dockerfile`, `docker-compose.yml` and a pm2 `ecosystem.config.js`.
- Documentation website (GitHub Pages) with a tutorial, the configuration reference and an
  interactive configuration generator, in 25 languages, with light and dark themes. It shows the
  version it was built from, and loads Google Analytics and Google AdSense, configured in
  `site/site.config.json`.
- npm scripts: `check` (alias `ci`), `coverage`, `build`, `preview`, `test:watch`,
  `docker:build`, `lint:fix` and `format:check`.
- GitHub Actions workflows: CI (lint, site build, tests on Node.js 22, 24 and 26, dependency
  audit, Docker build and smoke test), coverage reports on pull requests, CodeQL analysis,
  deployment of the website, a dynamic JavaScript badge and publishing release images to GHCR.
  Dependabot keeps dependencies, actions and the base image up to date.
- Documentation: a new README with badges, guides in `docs/` (including a translation guide), a
  contributing guide, a security policy, a support guide, a privacy policy, a code of conduct and
  this changelog.

### Changed

- The `interval` setting, previously unused, now sets the minimum number of seconds between two
  broadcasts. All transactions are sent one at a time, which avoids errors such as "You may only
  comment once every 3 seconds".
- After a successful reblog, the comment is posted even when voting is disabled or the upvote
  fails. Previously, comments were only posted after a successful upvote.
- The weight of the upvote on the bot's own comment is configurable with
  `comment_voting_percentage`. The default stays at 5%.
- The metadata of the bot's comments uses the first configured tag and identifies the app as
  `steem-reblogger-service/<version>`, instead of the hard-coded value `ilovecoding`.
- A post's category counts as one of its tags, and tags are compared case-insensitively.
- Log lines carry a level and an ISO 8601 timestamp, and can be written as JSON.
- The example configuration is now the valid JSON file `config.example.json` (previously
  `config.js`), `config.json` is git-ignored, and the example RPC node list is refreshed: most
  nodes from 2018 are offline.
- Node.js 22.13 or later is required.

### Fixed

- The bot stopped listening after the first RPC error: steem-js ends `streamOperations()` on
  error, and the failover never restarted it. The stream now retries with exponential backoff,
  fails over to the next RPC node and resumes from the last processed block without gaps.
- Posts with malformed `json_metadata` (invalid JSON or tags that are not a list) could crash the
  process.
- A missing `comment_blacklist` setting crashed the bot when a comment was configured.
- The list checks in the tag matching never took effect (`!x.constructor === Array`).
- The list of handled posts grew without bound; it is now capped.
- RPC requests could hang forever; they now time out after 30 seconds.

### Security

- Vulnerable transitive dependencies of steem-js (`ws` and, through `cross-fetch`, `node-fetch`)
  are replaced with patched versions through npm `overrides`. `npm audit` reports no
  vulnerabilities.
- The posting key is never logged, and `--check` redacts it.
- The Docker image runs as an unprivileged user, works with a read-only file system and ships
  without package managers.

## [1.0.0] - 2018-10-09

The original single-file `reblogger.js`: reblogs posts by tag, with blacklisted authors and tags,
automatic voting and an optional comment.

[Unreleased]: https://github.com/DoctorLai/SteemRebloggerService/compare/e9902a3...HEAD
[2.0.0]: https://github.com/DoctorLai/SteemRebloggerService/tree/e9902a3
[1.0.0]: https://github.com/DoctorLai/SteemRebloggerService/tree/8fce7a6
