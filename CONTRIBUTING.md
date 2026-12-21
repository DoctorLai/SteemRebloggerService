# Contributing

Thanks for your interest in improving the Steem Reblogger Service! Bug reports, ideas and pull
requests are all welcome. By participating, you agree to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting bugs and suggesting features

Open an [issue](https://github.com/DoctorLai/SteemRebloggerService/issues/new/choose) using one
of the templates. When you include logs or configuration, **remove your posting key**. Report
security vulnerabilities privately, as described in [SECURITY.md](SECURITY.md).

## Development setup

You need [Node.js](https://nodejs.org/) 22 or later; [.nvmrc](.nvmrc) pins the recommended
version (`nvm use`). Docker is optional and only needed to work on the image.

```bash
git clone https://github.com/DoctorLai/SteemRebloggerService.git
cd SteemRebloggerService
npm ci
npm test
```

To run the bot locally without broadcasting anything, use dry-run mode:

```bash
cp config.example.json config.json
npm run start:dry-run
```

## Scripts

| Command                 | Description                                                  |
| ----------------------- | ------------------------------------------------------------ |
| `npm test`              | Run the test suite.                                          |
| `npm run test:coverage` | Run the tests with coverage thresholds (writes `coverage/`). |
| `npm run lint`          | Lint with ESLint (`npm run lint:fix` fixes what it can).     |
| `npm run format`        | Format every file with Prettier.                             |
| `npm run validate`      | Everything CI checks: lint, format check and coverage.       |
| `npm run check-config`  | Validate `config.json` and print the effective settings.     |

## Making changes

1. Fork the repository and create a branch from `main`.
2. Make your change, with tests that cover it.
3. Run `npm run validate`.
4. Update the documentation (`README.md`, `docs/`) when behaviour or configuration changes, and
   add an entry under "Unreleased" in [CHANGELOG.md](CHANGELOG.md) for user-facing changes.
5. Open a pull request and fill in the template. CI must pass before merging.

[Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, ...) are
appreciated for commit messages.

## Guidelines

- **Code style.** ESLint and Prettier define the style; run `npm run format` before committing.
  The code base is CommonJS with `'use strict'`. Document exported functions and classes with
  JSDoc.
- **Design.** Keep modules small and focused. Pass collaborators (client, logger, clock) through
  constructors so they can be replaced in tests. Keep decision logic in pure functions such as
  those in `src/filters.js`.
- **Tests.** Tests must never touch the network or a real Steem account. Use `FakeSteemClient`
  and the other helpers in [test/helpers](test/helpers/index.js), or stub `fetch` as in
  [test/steem-client.test.js](test/steem-client.test.js). Prefer injected clocks and sleeps over
  real delays.
- **Configuration.** New settings belong in the schema in [src/config.js](src/config.js), with a
  sensible default, validation, tests, and an entry in
  [docs/configuration.md](docs/configuration.md) and [config.example.json](config.example.json).
- **Secrets.** Never commit `config.json`, `.env` or keys. The `.gitignore` and `.dockerignore`
  files are set up to prevent it; please keep it that way.
