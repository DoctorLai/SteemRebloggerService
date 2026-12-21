# Support

Thanks for using the Steem Reblogger Service! This page lists where to get help and how to solve
the most common problems.

## Where to get help

- **Documentation**: the [documentation website](https://doctorlai.github.io/SteemRebloggerService/)
  (25 languages), the [README](README.md) and the guides in [`docs/`](docs): configuration,
  deployment and architecture.
- **Questions and bug reports**: open an
  [issue](https://github.com/DoctorLai/SteemRebloggerService/issues/new/choose) using the bug
  report or feature request template. Search the
  [existing issues](https://github.com/DoctorLai/SteemRebloggerService/issues?q=is%3Aissue) first.
- **Security vulnerabilities**: do not open a public issue; follow [SECURITY.md](SECURITY.md).
- **Steem community**: the maintainer is [@justyy](https://steemit.com/@justyy) on Steemit.

When you ask for help, include the version (`npm start -- --version` or the Docker image tag), how
you run the bot, and the relevant logs with `log_level` set to `debug`. **Never share your posting
key**, and remove it from any configuration or log you paste.

## Troubleshooting

**The configuration is rejected at startup.** The error lists every problem, for example an
invalid account name or vote weight. Run `npm run check-config` (or `docker run <image> --check`)
until it passes. [docs/configuration.md](docs/configuration.md) describes every setting.

**A post was not reblogged.** The bot ignores replies, your own posts, posts that mention the bot
account, posts with a `re-` permlink and posts without a matching tag. Blacklists, the whitelist,
`min_reputation` and `max_reblogs_per_day` can also skip a post. Set `log_level` to `debug` to
see why each post was ignored, or run in dry-run mode to see what the bot would do. Posts
published while the bot was stopped are not processed.

**`missing required posting authority`.** The posting key does not belong to the configured
`account`. Check both values, and make sure you use the posting key, not the active or owner key.

**`You may only comment once every 3 seconds`** (or similar rate-limit errors). Increase
`interval` so that transactions are spaced out further.

**Not enough resource credits (RC).** Every reblog, vote and comment costs resource credits.
Power up more STEEM on the bot account, or lower the activity with `max_reblogs_per_day`.

**The bot keeps switching RPC nodes.** One of the configured nodes is failing. Remove dead nodes
from `rpc_nodes`; [config.example.json](config.example.json) lists nodes that were online
recently.

**Docker Compose refuses to start.** `bind source path does not exist` means `config.json` is
missing: run `cp config.example.json config.json` first.

**`docker compose ps` shows `unhealthy`.** The bot has not processed a block for two minutes,
usually because every RPC node is failing. Check `docker compose logs` and your `rpc_nodes`.

## Feature requests

Ideas are welcome! Open a
[feature request](https://github.com/DoctorLai/SteemRebloggerService/issues/new/choose) and
describe the problem you want to solve. Pull requests are even better: see
[CONTRIBUTING.md](CONTRIBUTING.md).
