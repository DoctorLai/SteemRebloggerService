# Security policy

## Supported versions

| Version | Supported |
| ------- | --------- |
| 2.x     | Yes       |
| 1.x     | No        |

## Reporting a vulnerability

Please **do not open a public issue** for security problems. Report them privately through
[GitHub's private vulnerability reporting](https://github.com/DoctorLai/SteemRebloggerService/security/advisories/new)
instead, with a description of the issue, the steps to reproduce it and its potential impact.

You should receive a response within a week. Once the issue is confirmed, a fix is prepared and
released, and the advisory is published with credit to the reporter unless you prefer otherwise.

## Protecting your keys

The service signs transactions with your account's private posting key, so treat its
configuration as a secret:

- **Use the posting key only.** The bot never needs the active or owner key, which control
  funds and account recovery.
- **Keep the key out of version control.** `config.json` and `.env` are git-ignored. Prefer the
  `REBLOGGER_POSTING_KEY` environment variable or a Docker secret read through
  `REBLOGGER_POSTING_KEY_FILE` (see [docs/configuration.md](docs/configuration.md)).
- **Restrict file permissions**, e.g. `chmod 600 config.json .env`.
- **Rotate the key** if you suspect it leaked: change your keys with your Steem wallet and
  update the configuration.

The service never logs the posting key, and `--check` prints it redacted. The Docker image runs
as an unprivileged user and its build context excludes local configuration files.

## Monitoring endpoints

`GET /health` and `GET /metrics` are read-only and never expose the posting key, but they reveal
the account name, the RPC node and the bot's activity. They listen on all interfaces of the
container or host, so publish `health_port` only to trusted networks, for example with
`127.0.0.1:8080:8080` in Docker Compose (see the commented example in `docker-compose.yml`).

## Documentation website

The [documentation website](https://doctorlai.github.io/SteemRebloggerService/) is a static page.
Its only third-party scripts are Google Analytics and Google AdSense (see [PRIVACY.md](PRIVACY.md)),
which run in the page like any other script. The configuration generator runs entirely in the
browser, never asks for the posting key and sends nothing over the network: never type a key into
the website.
