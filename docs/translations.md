# Translating the documentation website

The [documentation website](https://doctorlai.github.io/SteemRebloggerService/) is available in
25 languages. Corrections from native speakers are very welcome!

## How translations work

- Every language has one file in [`site/lang/`](../site/lang), named after its language code:
  `en.json`, `zh-CN.json` (Simplified Chinese), `zh-TW.json` (Traditional Chinese), and so on.
- Each file is a flat JSON object that maps keys such as `"hero.tagline"` to translated text.
  Translate `meta.title`, `meta.description` and `meta.keywords` too. Use a short summary and
  comma-separated terms that readers in that language would use.
- [`site/lang/en.json`](../site/lang/en.json) is the reference: every other file must have exactly
  the same keys.
- The page (`site/index.html`) marks translated elements with `data-i18n="key"` (and attributes
  with `data-i18n-aria-label`, `data-i18n-title`, `data-i18n-placeholder` or
  `data-i18n-content`). The build renders English at the site root and other languages at
  `<code>/`, for example `zh-CN/`. The language selector navigates to these pages.
- GitHub Pages serves files by path, not by query string. Use the language page's canonical
  URL for sharing and **View Page Source**. Old `?lang=` links need JavaScript to redirect
  visitors to that page.
- The supported languages, their native names and their writing direction (left to right or
  right to left) are listed in `LANGUAGES` in [`site/assets/i18n.js`](../site/assets/i18n.js).

## Rules for translators

1. **Keep code as it is.** Text between backticks (`` ` ``) is shown as code and must not be
   translated, for example `` `config.json` `` or `` `REBLOGGER_POSTING_KEY` ``. You may move it
   within the sentence.
2. **Keep placeholders.** `{author}`, `{permlink}` and `{title}` must appear unchanged.
3. **Keep names.** Steem, Docker, Node.js, Prometheus, GitHub, pm2 and @ilovecoding are not
   translated.
4. **Use plain text.** HTML is not interpreted; avoid straight double quotes (`"`) unless you
   escape them as `\"`.
5. **Be concise.** Labels and buttons should be about as short as the English text.

`npm run build` and `npm test` check every file and report missing or unknown keys, empty texts,
changed code spans and placeholders.

## Improving a translation

1. Edit `site/lang/<code>.json`.
2. Run `npm run build && npm run preview`, then open `http://127.0.0.1:8000/zh-CN/` (replace
   `zh-CN` with your code, or use `/` for English). Check the translated HTML and metadata.
3. Run `npm test` and open a pull request.

## Adding a language

1. Copy `site/lang/en.json` to `site/lang/<code>.json`, using a
   [BCP 47](https://www.rfc-editor.org/info/bcp47) code such as `sv` or `pt-BR`, and translate
   every value.
2. Add the language to `LANGUAGES` in `site/assets/i18n.js`, with its native name and, for
   right-to-left scripts, `dir: 'rtl'`.
3. Update the language count in the README badge, then build, test and open a pull request as
   above.
