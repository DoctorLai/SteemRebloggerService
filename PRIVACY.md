# Privacy policy

The Steem Reblogger Service is self-hosted, open-source software. This document explains what
data the bot and its documentation website handle. In short: **nothing is collected**.

## The bot

- **No telemetry.** The bot never sends analytics, crash reports or usage data to anyone,
  including the maintainers.
- **Network connections.** The bot only connects to the Steem RPC nodes listed in `rpc_nodes`.
  It reads public blockchain data (blocks, and account reputations when `min_reputation` is set)
  and broadcasts the transactions you configured it to make: reblogs, votes and comments. These
  transactions are public and permanent on the Steem blockchain.
- **Your posting key** is only used on your machine to sign transactions. The key itself is
  never sent anywhere and never written to the logs.
- **Storage.** The bot stores nothing on disk. Its logs go to standard output and standard
  error, and contain public information such as post links and block numbers.
- **Monitoring endpoints.** When `health_port` is set, `/health` and `/metrics` expose the
  service status (account name, RPC node, counters) to anyone who can reach the port. The Docker
  Compose file does not publish the port.

Whoever runs the bot operates it under their own responsibility, and remains responsible for
complying with the rules that apply to them.

## The documentation website

The [documentation website](https://doctorlai.github.io/SteemRebloggerService/) is a static page
hosted on GitHub Pages.

- **No cookies, analytics, trackers or advertising.** The page loads no third-party scripts,
  fonts or images.
- **Local preferences only.** Your language and theme choices are kept in your browser's
  `localStorage`, under keys prefixed with `steem-reblogger-service.`. They never leave your
  device; clear them through your browser settings.
- **Configuration generator.** The generator runs entirely in your browser: nothing you type is
  sent anywhere. It never asks for your posting key.
- **Hosting.** GitHub serves the website and may log technical data such as IP addresses, as
  described in the
  [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

## Contact

Questions about this policy: open an
[issue](https://github.com/DoctorLai/SteemRebloggerService/issues), or see [SUPPORT.md](SUPPORT.md).
