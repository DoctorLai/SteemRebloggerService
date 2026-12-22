# Privacy policy

The Steem Reblogger Service is self-hosted, open-source software. This document explains what
data the bot and its documentation website handle. In short: the bot collects nothing, and the
website uses Google Analytics and Google AdSense.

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

- **Google Analytics.** Like the other pages of doctorlai.github.io, the website loads the shared
  Google tag `https://doctorlai.github.io/ga.js` to measure visits with Google Analytics. Google
  may set cookies and receives technical data such as your IP address, your browser and the pages
  you visit. Local copies served over `http`, such as `npm run preview`, are not measured. You
  can opt out with the [Google Analytics opt-out add-on](https://tools.google.com/dlpage/gaoptout).
- **Google AdSense.** The website shows ads from Google AdSense. Google and other third-party
  vendors use cookies to show ads based on your visits to this and other websites. You can turn
  off personalised ads from Google in [My Ad Center](https://myadcenter.google.com/), and opt out
  of other vendors' ad cookies at [aboutads.info](https://www.aboutads.info/choices/). See also
  [how Google uses information from sites that use its services](https://policies.google.com/technologies/partner-sites).
- **Preferences.** The site saves your language and theme in `localStorage` under keys prefixed
  with `steem-reblogger-service.`. You can clear them in your browser settings. Translated pages
  include the language code in the URL.
- **Configuration generator.** The generator creates `config.json` in your browser without
  submitting the form. When you change languages, the site uses `sessionStorage` to pass the
  form values to the new page in the same tab, then removes them. It never asks for your posting key.
- **Hosting.** GitHub serves the website and may log technical data such as IP addresses, as
  described in the
  [GitHub General Privacy Statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement).

Both Google services are configured in [`site/site.config.json`](site/site.config.json). Copies of
the website published by others may use different settings.

## Contact

Questions about this policy: open an
[issue](https://github.com/DoctorLai/SteemRebloggerService/issues), or see [SUPPORT.md](SUPPORT.md).
