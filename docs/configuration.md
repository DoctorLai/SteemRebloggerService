# Configuration reference

The service is configured with a JSON file, environment variables, command line flags, or a mix
of them. Configuration files written for earlier versions keep working unchanged.

## Sources and precedence

Each setting is resolved from the first source that defines it, in this order:

1. **Command line flags**, e.g. `--dry-run`.
2. **Environment variables**: `REBLOGGER_` followed by the upper-cased setting name, e.g.
   `voting_percentage` becomes `REBLOGGER_VOTING_PERCENTAGE`. Empty variables are ignored.
3. **The configuration file.**
4. **Built-in defaults.**

The configuration file is the first of:

1. the path given with `--config <file>`;
2. the path in `REBLOGGER_CONFIG`;
3. `config.json` in the working directory.

A file chosen with `--config` or `REBLOGGER_CONFIG` must exist. The default `config.json` is
optional, so the service can run on environment variables alone (which suits containers).

Run `npm run check-config` (or `node src/cli.js --check`, or `docker run <image> --check`) to
validate the configuration and print the effective settings with the posting key redacted.

## Settings

| Setting                     | Environment variable                  | Type             | Default                       |
| --------------------------- | ------------------------------------- | ---------------- | ----------------------------- |
| `account`                   | `REBLOGGER_ACCOUNT`                   | account name     | _required_                    |
| `posting_key`               | `REBLOGGER_POSTING_KEY`               | private key      | _required unless dry run_     |
| `tags`                      | `REBLOGGER_TAGS`                      | list of tags     | _required_                    |
| `blacklist`                 | `REBLOGGER_BLACKLIST`                 | list of accounts | `[]`                          |
| `blacklist_tags`            | `REBLOGGER_BLACKLIST_TAGS`            | list of tags     | `[]`                          |
| `whitelist`                 | `REBLOGGER_WHITELIST`                 | list of accounts | `[]`                          |
| `min_reputation`            | `REBLOGGER_MIN_REPUTATION`            | integer 0-100    | `0`                           |
| `max_reblogs_per_day`       | `REBLOGGER_MAX_REBLOGS_PER_DAY`       | integer 0-10000  | `0`                           |
| `voting_percentage`         | `REBLOGGER_VOTING_PERCENTAGE`         | weight           | `0`                           |
| `comment`                   | `REBLOGGER_COMMENT`                   | string           | `""`                          |
| `comment_blacklist`         | `REBLOGGER_COMMENT_BLACKLIST`         | list of accounts | `[]`                          |
| `comment_voting_percentage` | `REBLOGGER_COMMENT_VOTING_PERCENTAGE` | weight           | `500`                         |
| `interval`                  | `REBLOGGER_INTERVAL`                  | seconds          | `3`                           |
| `rpc_nodes`                 | `REBLOGGER_RPC_NODES`                 | list of URLs     | `["https://api.steemit.com"]` |
| `dry_run`                   | `REBLOGGER_DRY_RUN`                   | boolean          | `false`                       |
| `log_level`                 | `REBLOGGER_LOG_LEVEL`                 | enum             | `info`                        |
| `log_format`                | `REBLOGGER_LOG_FORMAT`                | enum             | `text`                        |
| `health_port`               | `REBLOGGER_HEALTH_PORT`               | port             | `0`                           |

### `account`

The Steem account that reblogs, votes and comments, e.g. `ilovecoding`. A leading `@` is
removed and the name is lower-cased. It must be a valid Steem account name (3 to 16 characters).

### `posting_key`

The account's **private posting key** in WIF format (51 characters starting with `5`). The bot
only needs posting authority: never configure the active or owner key.

Avoid storing the key in `config.json`. Instead, set `REBLOGGER_POSTING_KEY`, or point
`REBLOGGER_POSTING_KEY_FILE` at a file that contains the key, for example a
[Docker secret](deployment.md#keeping-the-posting-key-in-a-docker-secret). If both are set,
`REBLOGGER_POSTING_KEY` wins. An empty value counts as not set.

The key is optional when `dry_run` is enabled. It is never logged.

### `tags`

A post is reblogged when it carries at least one of these tags. A post's tags are its category
(the first tag, stored as `parent_permlink`) plus the tags in its `json_metadata`. Tags are
compared case-insensitively, and a leading `#` is ignored.

### `blacklist` and `blacklist_tags`

Posts written by an account in `blacklist`, or carrying a tag in `blacklist_tags`, are never
reblogged. Skipped posts are logged at `info` level.

### `whitelist`

When the list is not empty, only posts written by these accounts are reblogged, which suits
community or team accounts. The other rules still apply: a whitelisted author's post must carry a
matching tag, and the blacklists win over the whitelist. Posts by other authors are skipped
silently (they are visible at `debug` level).

### `min_reputation`

The minimum reputation score of an author, as displayed by Steemit (new accounts start at 25),
for example `30`. Before reblogging a matching post, the bot looks up the author's reputation;
posts by authors below the threshold are skipped and logged. If the lookup fails, the post is
skipped too: missing a post is better than reblogging spam. `0` (the default) disables the
check.

### `max_reblogs_per_day`

The maximum number of posts reblogged in any rolling 24-hour window, which keeps your followers'
feeds readable and saves resource credits. Posts that are waiting to be reblogged count towards
the limit, so it is never exceeded. When the limit is reached, further matching posts are skipped
and logged. The count is kept in memory: after a restart, the bot counts from zero again. `0`
(the default) means unlimited.

### `voting_percentage`

The weight of the upvote cast on each reblogged post, in basis points: `10000` is 100% and
`500` is 5%. `0` (the default) disables voting. Despite the historical name, the value is not a
percentage.

### `comment`, `comment_blacklist` and `comment_voting_percentage`

When `comment` is a non-empty string, the bot replies to every post it reblogs with this text
(Markdown is supported), except for posts by authors in `comment_blacklist`. It then upvotes its
own comment with `comment_voting_percentage` (default `500`, i.e. 5%; `0` disables the upvote).
The bot never comments on its own posts or on replies.

The comment can contain these placeholders, which are replaced for each post:

| Placeholder  | Replaced with                          |
| ------------ | -------------------------------------- |
| `{author}`   | the author's account name, without `@` |
| `{permlink}` | the post's permlink                    |
| `{title}`    | the post's title                       |

For example: `"Thanks @{author}! Your post \"{title}\" was resteemed by @ilovecoding."`

Authors choose their titles freely, so `{title}` can bring their links, images or `@` mentions into
the bot's comment. Use it only if you trust the authors you reblog, for example with a
[`whitelist`](#whitelist).

### `interval`

The minimum number of seconds between two broadcast transactions (decimals are allowed). All
transactions are sent one at a time, which avoids errors such as "You may only comment once every
3 seconds" when several matching posts arrive at once.

### `rpc_nodes`

The HTTP(S) RPC endpoints to use. If a block-stream request fails or the stream makes no progress
for 60 seconds, the service moves to the next node (round robin). For example:

```json
"rpc_nodes": [
  "https://api.steemit.com",
  "https://api.justyy.com",
  "https://api.steemyy.com",
  "https://api.moecki.online",
  "https://api.steememory.com"
]
```

[config.example.json](../config.example.json) lists nodes that were verified to be online in
December 2026. WebSocket (`ws://`, `wss://`) endpoints are not supported. Configuration files
from version 1 may use a single `rpc_node` string instead; it is still accepted.

### `dry_run`

When `true`, the service evaluates posts as usual but only logs the actions it would take,
for example `[dry-run] Would reblog @alice/hello-world`. Use it to try out a configuration. The
`--dry-run` flag enables it too.

### `log_level` and `log_format`

`log_level` is one of `error`, `warn`, `info` (default) or `debug`. At `debug` level the service
also logs every processed block, why each new post (but not each reply) was ignored, and the stack
traces of errors.

`log_format` is `text` (default, human readable) or `json` (one JSON object per line, for log
aggregation). Errors and warnings go to stderr, everything else to stdout.

### `health_port`

When set to a port number, the service serves its status at `GET /health` (alias `/healthz`)
and Prometheus metrics at `GET /metrics` on that port; see
[Health checks and metrics](deployment.md#health-checks-and-metrics). `0` (the default) disables
the endpoints. The Docker image sets `REBLOGGER_HEALTH_PORT=8080`.

## Value formats

- **Lists** are JSON arrays in the configuration file and comma-separated strings in environment
  variables, e.g. `REBLOGGER_TAGS=ilovecoding,programming,coding`. Entries are trimmed and
  duplicates removed.
- **Booleans** in environment variables accept `true`/`false`, `1`/`0`, `yes`/`no` and `on`/`off`.
- **Numbers** in environment variables are parsed as decimal numbers.

## Validation

The configuration is validated at startup and every problem is reported at once, for example:

```text
Invalid configuration:
  - "posting_key" is required unless dry_run is enabled (set it in the config file, REBLOGGER_POSTING_KEY or REBLOGGER_POSTING_KEY_FILE)
  - REBLOGGER_VOTING_PERCENTAGE must be an integer between 0 and 10000 (10000 = 100%)
```

The service then exits with status code `1`. Unknown keys in the configuration file only produce
a warning, which helps to spot typos.

## Examples

A minimal configuration file, with the key provided through `REBLOGGER_POSTING_KEY`:

```json
{
  "account": "ilovecoding",
  "tags": ["ilovecoding", "programming", "coding"]
}
```

A configuration that votes 5%, comments, skips some authors and tags, ignores low-reputation
authors and reblogs at most 20 posts a day:

```json
{
  "account": "ilovecoding",
  "tags": ["ilovecoding", "programming", "coding"],
  "blacklist": ["spammer"],
  "blacklist_tags": ["test", "nsfw"],
  "min_reputation": 30,
  "max_reblogs_per_day": 20,
  "voting_percentage": 500,
  "comment": "Thanks @{author}! Resteemed by @ilovecoding. Keep coding!",
  "comment_blacklist": ["grumpy"],
  "rpc_nodes": ["https://api.steemit.com", "https://api.justyy.com"]
}
```

The [configuration generator](https://doctorlai.github.io/SteemRebloggerService/#generator) on the
documentation website creates such a file interactively.

A simpler configuration using only environment variables:

```bash
export REBLOGGER_ACCOUNT=ilovecoding
export REBLOGGER_POSTING_KEY_FILE=/run/secrets/posting_key
export REBLOGGER_TAGS=ilovecoding,programming,coding
export REBLOGGER_BLACKLIST_TAGS=test,nsfw
export REBLOGGER_VOTING_PERCENTAGE=500
npm start
```
