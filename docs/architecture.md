# Architecture

This document describes how the service works internally. For usage, see the
[README](../README.md).

## Overview

```mermaid
flowchart TD
    CLI["cli.js<br/>arguments, config, signals"] --> Service
    CLI --> Health["health-server.js<br/>GET /health, GET /metrics"]
    Health -. status .-> Service
    Service["service.js<br/>RebloggerService"] --> Stream["block-stream.js<br/>BlockStream"]
    Service --> Filters["filters.js<br/>evaluatePost / shouldComment"]
    Service --> Throttle["throttle.js<br/>Throttle"]
    Stream --> Client["steem-client.js<br/>SteemClient"]
    Throttle --> Client
    Client --> SteemJS["steem-js"] --> RPC[("Steem RPC nodes")]
```

| Module             | Responsibility                                                                                                                           |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------- |
| `cli.js`           | Parses arguments, loads the configuration, wires the components together, starts the health server and shuts down on `SIGINT`/`SIGTERM`. |
| `config.js`        | Loads `config.json` and `REBLOGGER_*` variables, validates and normalises every setting and returns a frozen configuration object.       |
| `service.js`       | `RebloggerService`: turns matching posts into reblogs, votes and comments; tracks statistics and health.                                 |
| `filters.js`       | Pure functions that decide whether a post is reblogged or receives a comment, render comments and convert reputations.                   |
| `block-stream.js`  | `BlockStream`: emits the operations of every new block, in order, and survives RPC failures.                                             |
| `steem-client.js`  | `SteemClient`: promise-based wrapper around steem-js with node failover and request timeouts.                                            |
| `throttle.js`      | `Throttle`: runs broadcasts one at a time with a minimum interval.                                                                       |
| `health-server.js` | HTTP server for `GET /health` and `GET /metrics`.                                                                                        |
| `metrics.js`       | Renders the service status in the Prometheus text format.                                                                                |
| `healthcheck.js`   | Probe for the Docker `HEALTHCHECK`.                                                                                                      |
| `logger.js`        | Levelled logger with text and JSON output.                                                                                               |

Components receive their collaborators through their constructors (dependency injection), which
lets the tests replace the blockchain with in-memory fakes.

## Block streaming

`BlockStream` polls `get_dynamic_global_properties` every 3 seconds, Steem's block interval. It
then fetches every block from the next unprocessed one up to the head block and passes each
operation to the service.

- It starts at the head block when the service starts, so historical posts are not reblogged.
- When an RPC request fails, the error is reported, the client fails over to the next RPC node
  and the request is retried after an exponential backoff: 1 s, 2 s, 4 s, and so on, up to 30 s.
- A node that answers but provides no new block for 60 seconds, because it is stuck or behind the
  blocks already processed, is treated the same way, so the client fails over.
- After a failure or a restart of polling, streaming resumes from the first block that has not
  been processed, so no block is skipped. If a node does not have a block yet, it is fetched
  again on the next poll.
- An exception thrown while handling one operation is logged and does not affect the others.

This replaces `steem.api.streamOperations()`, used in version 1. That function stops for good
at its first error, and its 200 ms polling put needless load on public nodes.

## Deciding which posts to reblog

The service only looks at `comment` operations, which Steem uses for both posts and replies.
`evaluatePost()` checks, in this order:

| Check                                        | Skip reason          |
| -------------------------------------------- | -------------------- |
| The operation has an author and a permlink   | `invalid-operation`  |
| It is a root post (`parent_author` is empty) | `not-root-post`      |
| The author is not the bot account            | `own-post`           |
| The permlink does not start with `re-`       | `reply-permlink`     |
| The body does not mention the bot account    | `mentions-account`   |
| At least one tag matches `tags`              | `no-matching-tag`    |
| The author is in `whitelist`, if one is set  | `not-whitelisted`    |
| The author is not in `blacklist`             | `blacklisted-author` |
| No tag matches `blacklist_tags`              | `blacklisted-tag`    |

Posts skipped by a blacklist are logged at `info` level. The other skip reasons are logged at
`debug` level, except for invalid operations and replies, which are far too frequent.

A post's tags are its category (`parent_permlink`) plus the tags in its `json_metadata`. The
metadata is untrusted user input: malformed JSON or unexpected shapes yield no tags instead of an
exception.

Steem emits another `comment` operation whenever a post is edited. The service remembers the
last 10,000 posts it handled and ignores repeats, so edits are not reblogged twice.

Two more checks apply to matching posts. When `max_reblogs_per_day` is set, the post is skipped if
the reblogs of the last 24 hours plus the accepted posts that have not been reblogged yet have
reached the limit. Counting those posts guarantees that the limit is never exceeded while the
process runs (the count is kept in memory, so a restart starts a new one); a post stops
counting as pending in the same step that records its reblog, or as soon as it is rejected, so it
is never counted twice. When `min_reputation` is set,
the author's account is fetched (`get_accounts`) and its raw reputation converted with the same
formula as Steemit, before anything is broadcast; a failed lookup skips the post.

## Processing a post

Each matching post is processed in the background, so slow broadcasts never hold up the block
stream:

```mermaid
sequenceDiagram
    participant S as RebloggerService
    participant T as Throttle
    participant C as SteemClient
    opt min_reputation > 0
        S->>C: get_accounts (author)
    end
    S->>T: reblog
    T->>C: custom_json "follow" ["reblog", ...]
    alt reblog failed
        S-->>S: log, count the failure, stop
    end
    S->>T: vote (voting_percentage > 0)
    S->>T: comment with placeholders filled (comment set, author not in comment_blacklist)
    S->>T: vote on own comment (comment_voting_percentage > 0)
```

All broadcasts go through one `Throttle`, which runs them one at a time and keeps `interval`
seconds between them. Failed broadcasts are logged and counted, never thrown. A failed upvote
does not prevent the comment, but a failed comment skips the upvote of that comment. Once 100
posts are in progress, further matches are dropped with a warning, so memory stays bounded even
if the RPC nodes are very slow.

In dry-run mode, the broadcast step logs the intended action and reports success without
contacting the network, so the whole pipeline can be observed safely.

## Talking to Steem

`SteemClient` wraps steem-js, which signs transactions with the posting key and serialises them.
steem-js uses a process-wide singleton for its connection settings, so there is exactly one
client per process. The client:

- sends every request through Node's built-in `fetch`, with a 30-second timeout
  (`AbortSignal.timeout`), so a hung node cannot stall the service;
- switches to the next configured node when `failover()` is called (round robin);
- converts steem-js callbacks into promises and normalises errors into `Error` objects.

steem-js has not been released since 2020, and some of its transitive dependencies had known
vulnerabilities. `package.json` uses npm `overrides` to pin patched versions of `ws` and
`cross-fetch`. The integration tests sign and broadcast real transactions with steem-js over a
stubbed network to confirm that the overrides work.

## Health and metrics

The service is healthy while it is running and has processed a block (or started) within the
last two minutes. Since blocks arrive every 3 seconds, a longer gap means every RPC node is
failing or the process is stuck.

`RebloggerService#status()` is the single source of truth for monitoring: `/health` serves it as
JSON and `/metrics` renders it as Prometheus gauges and counters. Rendering errors produce a
`500` response instead of crashing the process.

## Shutdown

On `SIGINT` or `SIGTERM` the CLI:

1. stops the block stream, waiting at most 1 second for a pending RPC request (whose result is
   discarded);
2. waits up to 8 seconds for posts that are being processed;
3. closes the health server and exits with status `0`.

This fits within the 10-second grace period that Docker allows by default. A second signal
terminates the process immediately.

## Documentation website

The website in [`site/`](../site) is plain HTML, CSS and JavaScript, without a framework. Its only
external resources are the Google Analytics and Google AdSense tags:

- `index.html` is a template. Translated elements carry `data-i18n="key"` attributes.
- `scripts/build-site.js` validates each `lang/<code>.json` file against `en.json` (same keys,
  code spans and placeholders). It renders `dist/index.html` in English and a separate
  `dist/<code>/index.html` for each translation, with its own language, direction, title,
  description, keywords and embedded messages for interactive controls. Each page links to its
  canonical URL and all language alternatives, and shows the date and hash of the last commit.
  `dist/sitemap.xml` lists the canonical URLs.
- `site.config.json` enables the Google tags, which the build inserts into the page head; the file
  itself is not published. Elements marked with `data-if="analytics"`, `"adsense"` or
  `"no-tracking"` are only kept when the condition holds, so the privacy answer of the FAQ always
  matches the configuration.
- `assets/app.js` opens the requested language page. Legacy `?lang=` links take precedence,
  then the language in the path. At the root the site checks the saved preference and browser
  languages. Language changes preserve the current section and other query parameters.
  Without JavaScript, visitors can follow the language links in the HTML.
- `assets/config-builder.js` turns the generator form into a `config.json`. It is a pure module,
  and the tests check that its output passes the service's own validation.

`i18n.js` and `config-builder.js` work both in the browser and in Node.js, so they are unit
tested like the rest of the code.

## Testing

Tests run with [Vitest](https://vitest.dev/) and `node:assert`, and never touch the network:

- pure modules (`filters`, `config`, `logger`, `metrics`, `throttle`, `utils`) and the website
  modules have unit tests;
- `BlockStream`, `RebloggerService` and the CLI run against `FakeSteemClient`, an in-memory
  blockchain that records broadcasts;
- `SteemClient` is also tested with the real steem-js library and a stubbed `fetch`, which checks
  the JSON-RPC requests and the signed transactions;
- the health endpoint, the Docker healthcheck probe and the preview server run against real
  HTTP servers;
- every translation is checked for completeness and consistency.

`npm run coverage` enforces the thresholds of [vitest.config.mjs](../vitest.config.mjs) (90% of
lines, statements and functions, 85% of branches). On pull requests, the Coverage workflow posts
the report as a comment, or in the job summary for pull requests from forks.
