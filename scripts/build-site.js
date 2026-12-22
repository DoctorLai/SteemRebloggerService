#!/usr/bin/env node
'use strict';

// Builds the documentation site from site/ into dist/: validates every
// translation, pre-renders an HTML page per language, lists the pages in
// sitemap.xml, adds the Google Analytics and AdSense tags enabled in
// site/site.config.json, and stamps the version ("2026-12-21 (abc1234)": date
// and hash of the last commit).

const { execFileSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');
const pkg = require('../package.json');
const {
  DEFAULT_LANGUAGE,
  LANGUAGES,
  escapeHtml,
  languagePath,
  renderInlineHtml,
} = require('../site/assets/i18n');

const ROOT = path.join(__dirname, '..');
const SOURCE_DIR = path.join(ROOT, 'site');
const OUTPUT_DIR = path.join(ROOT, 'dist');

const SITE_CONFIG_FILE = 'site.config.json';
const SCRIPT_URL = /^https:\/\/[^\s"'<>]+$/;
const ADSENSE_CLIENT = /^ca-pub-\d{16}$/;
const ADSENSE_SCRIPT = 'https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js';
const TAG_PLACEHOLDER = /^([ \t]*)<!-- %%(ANALYTICS|ADSENSE)%% -->\r?\n/gm;
// An element on its own line, kept only when its condition holds.
const CONDITIONAL_ELEMENT =
  /^([ \t]*)<([a-z][a-z0-9]*)\b([^>]*?)\s+data-if="([^"]+)"([^>]*)>([\s\S]*?)<\/\2>(\r?\n)?/gm;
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

/**
 * Reads the third-party tags of the site from `site.config.json`: Google
 * Analytics (`analytics.src`, a script URL) and Google AdSense
 * (`adsense.client`, the publisher ID). A missing file disables both.
 *
 * @param {string} sourceDir
 * @returns {SiteConfig}
 */
function loadSiteConfig(sourceDir) {
  const file = path.join(sourceDir, SITE_CONFIG_FILE);
  if (!fs.existsSync(file)) {
    return validateSiteConfig({});
  }
  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    throw new Error(`${SITE_CONFIG_FILE}: ${err.message}`, { cause: err });
  }
  return validateSiteConfig(raw);
}

/**
 * @typedef {object} SiteConfig
 * @property {{ enabled: boolean, src: string }} analytics
 * @property {{ enabled: boolean, client: string }} adsense
 */

/**
 * Validates the content of `site.config.json`. The values end up in the
 * page, so only well-formed URLs and publisher IDs are accepted.
 *
 * @param {unknown} raw
 * @returns {SiteConfig}
 */
function validateSiteConfig(raw) {
  const problems = [];
  const section = (name, field, pattern, example) => {
    const value = raw?.[name] ?? {};
    if (value.enabled !== undefined && typeof value.enabled !== 'boolean') {
      problems.push(`"${name}.enabled" must be true or false`);
    }
    const enabled = value.enabled === true;
    if (enabled && !(typeof value[field] === 'string' && pattern.test(value[field]))) {
      problems.push(`"${name}.${field}" must look like ${example}`);
    }
    return { enabled, [field]: enabled ? value[field] : '' };
  };
  const config = {
    analytics: section('analytics', 'src', SCRIPT_URL, 'https://example.com/analytics.js'),
    adsense: section('adsense', 'client', ADSENSE_CLIENT, 'ca-pub-0123456789012345'),
  };
  if (problems.length > 0) {
    throw new Error(`Invalid ${SITE_CONFIG_FILE}:\n  - ${problems.join('\n  - ')}`);
  }
  return config;
}

/**
 * Keeps the elements marked with `data-if="condition"` whose condition holds,
 * and removes the others (with their line).
 *
 * @param {string} html
 * @param {Record<string, boolean>} conditions
 * @returns {string}
 */
function applyConditions(html, conditions) {
  return html.replace(
    CONDITIONAL_ELEMENT,
    (_match, indent, tag, before, condition, after, content, newline = '') => {
      if (!Object.hasOwn(conditions, condition)) {
        throw new Error(`index.html uses the unknown condition data-if="${condition}"`);
      }
      return conditions[condition]
        ? `${indent}<${tag}${before}${after}>${content}</${tag}>${newline}`
        : '';
    },
  );
}

/**
 * Replaces the `<!-- %%ANALYTICS%% -->` and `<!-- %%ADSENSE%% -->` lines with
 * the enabled tags.
 *
 * @param {string} html
 * @param {SiteConfig} siteConfig
 * @returns {string}
 */
function insertTags(html, { analytics, adsense }) {
  const tags = {
    ANALYTICS: analytics.enabled && `<script async src="${escapeHtml(analytics.src)}"></script>`,
    ADSENSE:
      adsense.enabled &&
      `<script async src="${ADSENSE_SCRIPT}?client=${escapeHtml(adsense.client)}" ` +
        'crossorigin="anonymous"></script>',
  };
  return html.replace(TAG_PLACEHOLDER, (_match, indent, name) =>
    tags[name] ? `${indent}${tags[name]}\n` : '',
  );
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
 * @param {SiteConfig} [options.siteConfig] defaults to `site.config.json`.
 * @returns {{ outDir: string, version: string, languages: number }}
 */
function buildSite({
  sourceDir = SOURCE_DIR,
  outDir = OUTPUT_DIR,
  version = siteVersion(),
  release = pkg.version,
  siteConfig = loadSiteConfig(sourceDir),
} = {}) {
  const locales = loadLocales(path.join(sourceDir, 'lang'));
  const problems = validateLocales(locales);
  if (problems.length > 0) {
    throw new Error(`Invalid translations:\n  - ${problems.join('\n  - ')}`);
  }
  fs.rmSync(outDir, { recursive: true, force: true });
  fs.cpSync(sourceDir, outDir, {
    recursive: true,
    filter: (source) => source !== path.join(sourceDir, SITE_CONFIG_FILE),
  });

  const { analytics, adsense } = siteConfig;
  const template = applyConditions(fs.readFileSync(path.join(sourceDir, 'index.html'), 'utf8'), {
    analytics: analytics.enabled,
    adsense: adsense.enabled,
    'no-tracking': !analytics.enabled && !adsense.enabled,
  });
  const pageUrl = (code) => escapeHtml(new URL(languagePath(code), pkg.homepage).href);
  const alternates = LANGUAGES.map(
    ({ code }) => `<link rel="alternate" hreflang="${code}" href="${pageUrl(code)}" />`,
  );
  alternates.push(
    `<link rel="alternate" hreflang="x-default" href="${pageUrl(DEFAULT_LANGUAGE)}" />`,
  );
  const shared = insertTags(template, siteConfig)
    .replace('<!-- %%ALTERNATES%% -->', () => alternates.join('\n    '))
    .replaceAll('%%VERSION%%', () => escapeHtml(version.label))
    .replaceAll('%%RELEASE%%', () => escapeHtml(release));

  for (const { code, dir } of LANGUAGES) {
    const messages = locales[code];
    const links = LANGUAGES.map(
      (language) =>
        `<a href="${languagePath(language.code, code)}" lang="${language.code}" dir="${language.dir}">${escapeHtml(language.name)}</a>`,
    );
    const html = localizeHtml(shared, messages)
      .replace('%%LANG%%', code)
      .replace('%%DIR%%', dir)
      .replaceAll('%%ROOT%%', languagePath(DEFAULT_LANGUAGE, code))
      .replace('%%CANONICAL%%', () => pageUrl(code))
      .replace('<!-- %%LANGUAGE_LINKS%% -->', () => links.join(' &middot; '))
      .replace('%%MESSAGES%%', () => JSON.stringify(messages).replace(/</g, '\\u003c'));
    if (html.includes('%%')) {
      throw new Error(`index.html (${code}) contains an unknown %%PLACEHOLDER%%`);
    }
    const directory = path.join(outDir, languagePath(code));
    fs.mkdirSync(directory, { recursive: true });
    fs.writeFileSync(path.join(directory, 'index.html'), html);
  }
  const sitemapUrls = LANGUAGES.map(({ code }) => `  <url><loc>${pageUrl(code)}</loc></url>\n`);
  fs.writeFileSync(
    path.join(outDir, 'sitemap.xml'),
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
      '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
      `${sitemapUrls.join('')}</urlset>\n`,
  );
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

module.exports = {
  applyConditions,
  buildSite,
  loadLocales,
  loadSiteConfig,
  localizeHtml,
  siteVersion,
  validateLocales,
};
