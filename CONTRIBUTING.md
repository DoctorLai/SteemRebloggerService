# Contributing

Thanks for your interest in improving the Steem Reblogger Service! Bug reports, ideas,
translations and pull requests are all welcome. By participating, you agree to follow the
[Code of Conduct](CODE_OF_CONDUCT.md).

## Reporting bugs and suggesting features

Open an [issue](https://github.com/DoctorLai/SteemRebloggerService/issues/new/choose) using one
of the templates; [SUPPORT.md](SUPPORT.md) lists common problems first. When you include logs or
configuration, **remove your posting key**. Report security vulnerabilities privately, as
described in [SECURITY.md](SECURITY.md).

## Development setup

You need [Node.js](https://nodejs.org/) 22.13 or later; [.nvmrc](.nvmrc) pins the recommended
version (`nvm use`). Docker is optional and only needed to work on the image.

```bash
git clone https://github.com/DoctorLai/SteemRebloggerService.git
cd SteemRebloggerService
npm ci
npm run check
```

To run the bot locally without broadcasting anything, use dry-run mode:

```bash
cp config.example.json config.json
npm run start:dry-run
```

To work on the documentation website, build it and serve it locally:

```bash
npm run build && npm run preview   # http://127.0.0.1:8000/
```

## Scripts

| Command                 | Description                                                                |
| ----------------------- | -------------------------------------------------------------------------- |
| `npm test`              | Run the test suite with [Vitest](https://vitest.dev/).                     |
| `npm run test:watch`    | Re-run the tests on every change.                                          |
| `npm run coverage`      | Run the tests and enforce the coverage thresholds (writes `coverage/`).    |
| `npm run lint`          | Lint with ESLint (`npm run lint:fix` fixes what it can).                   |
| `npm run format`        | Format every file with Prettier (`npm run format:check` only checks).      |
| `npm run build`         | Validate the translations and build the documentation site into `dist/`.   |
| `npm run preview`       | Serve `dist/` at http://127.0.0.1:8000/ (set `PORT` to change the port).   |
| `npm run check`         | Everything CI checks: lint, format check, coverage and build. Alias: `ci`. |
| `npm run docker:build`  | Build the Docker image.                                                    |
| `npm run check-config`  | Validate `config.json` and print the effective settings.                   |
| `npm run start:dry-run` | Run the bot without broadcasting anything.                                 |

## Making changes

1. Fork the repository and create a branch from `main`.
2. Make your change, with tests that cover it.
3. Run `npm run check`.
4. Update the documentation (`README.md`, `docs/`, the website texts in `site/lang/en.json`) when
   behaviour or configuration changes, and add an entry under "Unreleased" in
   [CHANGELOG.md](CHANGELOG.md) for user-facing changes.
5. Open a pull request and fill in the template. CI must pass before merging. The Coverage
   workflow posts the coverage report as a comment; for pull requests from forks, which only get a
   read-only token, the report is in the summary of the workflow run instead.

[Conventional Commits](https://www.conventionalcommits.org/) (`feat:`, `fix:`, `docs:`, ...) are
appreciated for commit messages.

## Guidelines

- **Code style.** ESLint and Prettier define the style; run `npm run format` before committing.
  The code base is CommonJS with `'use strict'`. Document exported functions and classes with
  JSDoc.
- **Design.** Keep modules small and focused. Pass collaborators (client, logger, clock) through
  constructors so they can be replaced in tests. Keep decision logic in pure functions such as
  those in `src/filters.js`.
- **Tests.** Tests use Vitest (with its globals) and `node:assert`, and must never touch the
  network or a real Steem account. Use `FakeSteemClient` and the other helpers in
  [test/helpers](test/helpers/index.js), or stub `fetch` as in
  [test/steem-client.test.js](test/steem-client.test.js). Prefer injected clocks and sleeps over
  real delays. Coverage must stay above the thresholds in
  [vitest.config.mjs](vitest.config.mjs).
- **Configuration.** New settings belong in the schema in [src/config.js](src/config.js), with a
  sensible default, validation, tests, and an entry in
  [docs/configuration.md](docs/configuration.md), [config.example.json](config.example.json) and
  the configuration table of the website.
- **Translations.** Text shown on the website lives in `site/lang/*.json`; see
  [docs/translations.md](docs/translations.md). When you add or change an English text, update
  the other languages too (a best-effort translation is fine; native speakers can refine it).
- **Secrets.** Never commit `config.json`, `.env` or keys. The `.gitignore` and `.dockerignore`
  files are set up to prevent it; please keep it that way.

## Releasing

Maintainers follow [docs/deployment.md](docs/deployment.md#releasing): update the version and the
changelog, then push a `vX.Y.Z` tag. The website is published automatically from `main`.
