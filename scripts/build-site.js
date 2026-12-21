#!/usr/bin/env node
'use strict';

// Builds the documentation site from site/ into dist/: validates every
// translation, pre-renders the English texts into index.html, and stamps the
// version ("2026-12-21 (abc1234)": date and hash of the last commit).

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  escapeHtml,
  renderInlineHtml,
} = require('../site/assets/i18n');

const ROOT = path.join(__dirname, '..');
const SOURCE_DIR = path.join(ROOT, 'site');
const OUTPUT_DIR = path.join(ROOT, 'dist');

const LOCALIZED_ATTRIBUTES = ['aria-label', 'title', 'placeholder', 'content'];
const PLACEHOLDER = /\{[a-z]+\}/g;
const TRANSLATED_ELEMENT =
  /<([a-z][a-z0-9]*)\b([^>]*?)\bdata-i18n="([^"]+)"([^>]*)>[\s\S]*?<\/\1>/g;
const TAG_WITH_LOCALIZED_ATTRIBUTE = new RegExp(
  `<[a-z][a-z0-9]*\\b[^>]*\\bdata-i18n-(?:${LOCALIZED_ATTRIBUTES.join('|')})="[^"]+"[^>]*>`,
  'g',
);

/**
 * Determines the site version from the last commit, falling back to today
 * and `GITHUB_SHA` (or "dev") when git is unavailable.
 *
 * @returns {{ date: string, commit: string, label: string }}
 */
function siteVersion({ cwd = ROOT, env = process.env, now = () => new Date(), git = runGit } = {}) {
  let date;
  let commit;
  try {
    [date, commit] = git(['log', '-1', '--format=%cs %h'], cwd).split(' ');
  } catch {
    // Not a git checkout.
  }
  if (!date || !commit) {
    date = now().toISOString().slice(0, 10);
    commit = env.GITHUB_SHA ? env.GITHUB_SHA.slice(0, 7) : 'dev';
  }
  return { date, commit, label: `${date} (${commit})` };
}

function runGit(args, cwd) {
  return execFileSync('git', args, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'ignore'],
  }).trim();
}

/**
 * @param {string} dir
 * @returns {Record<string, Record<string, string>>} translations by language code.
 */
function loadLocales(dir) {
  const locales = {};
  for (const file of fs.readdirSync(dir).filter((name) => name.endsWith('.json'))) {
    try {
      locales[path.basename(file, '.json')] = JSON.parse(
        fs.readFileSync(path.join(dir, file), 'utf8'),
      );
    } catch (err) {
      throw new Error(`${file}: ${err.message}`, { cause: err });
    }
  }
  return locales;
}

function codeSpans(text) {
  return text.split('`').filter((_part, index) => index % 2 === 1);
}

function sameItems(left, right) {
  return JSON.stringify([...left].sort()) === JSON.stringify([...right].sort());
}

/**
 * Checks that every language has a complete translation: the same keys as
 * English, non-empty strings, and the same placeholders and code spans.
 *
 * @param {Record<string, Record<string, string>>} locales
 * @param {{ languages?: ReadonlyArray<{ code: string }>, reference?: string }} [options]
 * @returns {string[]} the problems found.
 */
function validateLocales(locales, { languages = LANGUAGES, reference = DEFAULT_LANGUAGE } = {}) {
  const problems = [];
  const codes = languages.map((language) => language.code);
  for (const code of codes) {
    if (!(code in locales)) {
      problems.push(`${code}: translation file is missing`);
    }
  }
  const base = locales[reference];
  if (!base) {
    return problems;
  }
  for (const [code, messages] of Object.entries(locales)) {
    if (!codes.includes(code)) {
      problems.push(`${code}: not a supported language (see LANGUAGES in site/assets/i18n.js)`);
      continue;
    }
    for (const key of Object.keys(base)) {
      if (!(key in messages)) {
        problems.push(`${code}: missing "${key}"`);
      }
    }
    for (const [key, value] of Object.entries(messages)) {
      if (!(key in base)) {
        problems.push(`${code}: unknown key "${key}"`);
      } else if (typeof value !== 'string' || value.trim() === '') {
        problems.push(`${code}: "${key}" must be a non-empty string`);
      } else if ((value.split('`').length - 1) % 2 !== 0) {
        problems.push(`${code}: "${key}" has an unbalanced backtick`);
      } else if (!sameItems(codeSpans(value), codeSpans(base[key]))) {
        problems.push(`${code}: "${key}" must keep the code spans of the English text`);
      } else if (!sameItems(value.match(PLACEHOLDER) ?? [], base[key].match(PLACEHOLDER) ?? [])) {
        problems.push(`${code}: "${key}" must keep the placeholders of the English text`);
      }
    }
  }
  return problems;
}

function setAttribute(tag, name, value) {
  const escaped = escapeHtml(value);
  const existing = new RegExp(`(\\s${name}=")[^"]*(")`);
  if (existing.test(tag)) {
    return tag.replace(existing, (_match, start, end) => `${start}${escaped}${end}`);
  }
  return tag.replace(/(\s*\/?>)$/, ` ${name}="${escaped}"$1`);
}

/**
 * Fills the elements marked with `data-i18n="key"` (text content) and
 * `data-i18n-<attribute>="key"` (attribute values) with translations.
 *
 * @param {string} html
 * @param {Record<string, string>} messages
 * @returns {string}
 */
function localizeHtml(html, messages) {
  const lookup = (key) => {
    if (typeof messages[key] !== 'string') {
      throw new Error(`index.html uses the unknown translation key "${key}"`);
    }
    return messages[key];
  };
  return html
    .replace(
      TRANSLATED_ELEMENT,
      (_match, tag, before, key, after) =>
        `<${tag}${before}data-i18n="${key}"${after}>${renderInlineHtml(lookup(key))}</${tag}>`,
    )
    .replace(TAG_WITH_LOCALIZED_ATTRIBUTE, (tag) => {
      let result = tag;
      for (const attribute of LOCALIZED_ATTRIBUTES) {
        const marker = new RegExp(`\\sdata-i18n-${attribute}="([^"]+)"`).exec(tag);
        if (marker) {
          result = setAttribute(result, attribute, lookup(marker[1]));
        }
      }
      return result;
    });
}

/**
 * Builds the site into `outDir`.
 *
 * @param {object} [options]
 * @param {string} [options.sourceDir]
 * @param {string} [options.outDir]
 * @param {{ label: string, date: string, commit: string }} [options.version]
 * @param {string} [options.release] the package version.
 * @returns {{ outDir: string, version: string, languages: number }}
 */
function buildSite({
  sourceDir = SOURCE_DIR,
  outDir = OUTPUT_DIR,
  version = siteVersion(),
  release = pkg.version,
} = {}) {
  const locales = loadLocales(path.join(sourceDir, 'lang'));
  const problems = validateLocales(locales);
  if (problems.length > 0) {
    throw new Error(`Invalid translations:\n  - ${problems.join('\n  - ')}`);
  }
  const english = locales[DEFAULT_LANGUAGE];

  fs.rmSync(outDir, { recursive: true, force: true });
  fs.cpSync(sourceDir, outDir, { recursive: true });

  const template = fs.readFileSync(path.join(sourceDir, 'index.html'), 'utf8');
  const html = localizeHtml(template, english)
    .replaceAll('%%VERSION%%', () => escapeHtml(version.label))
    .replaceAll('%%RELEASE%%', () => escapeHtml(release))
    .replace('%%DEFAULT_MESSAGES%%', () => JSON.stringify(english).replace(/</g, '\\u003c'));
  if (html.includes('%%')) {
    throw new Error('index.html contains an unknown %%PLACEHOLDER%%');
  }
  fs.writeFileSync(path.join(outDir, 'index.html'), html);
  fs.writeFileSync(
    path.join(outDir, 'version.json'),
    `${JSON.stringify({ version: version.label, date: version.date, commit: version.commit, release }, null, 2)}\n`,
  );
  return { outDir, version: version.label, languages: Object.keys(locales).length };
}

if (require.main === module) {
  try {
    const result = buildSite();
    process.stdout.write(
      `Built the documentation site in ${path.relative(ROOT, result.outDir)}/ ` +
        `(version ${result.version}, ${result.languages} languages)\n`,
    );
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { buildSite, loadLocales, localizeHtml, siteVersion, validateLocales };
