'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { homepage } = require('../package.json');
const builder = require('../site/assets/config-builder');
const i18n = require('../site/assets/i18n');
const {
  applyConditions,
  buildSite,
  loadLocales,
  loadSiteConfig,
  localizeHtml,
  siteVersion,
  validateLocales,
} = require('../scripts/build-site');
const { isValidAccountName, resolveConfig } = require('../src/config');
const { TEST_WIF } = require('./helpers');

const ROOT = path.join(__dirname, '..');
const SITE = path.join(ROOT, 'site');
const VERSION = { label: '2026-12-21 (abc1234)', date: '2026-12-21', commit: 'abc1234' };
const NO_TAGS = { analytics: { enabled: false, src: '' }, adsense: { enabled: false, client: '' } };

/** The keys of the privacy answers that a built page shows. */
function privacyAnswers(html) {
  return [...html.matchAll(/data-i18n="(faq\.privacy\.(?!question)[^"]+)"/g)].map(([, key]) => key);
}

function withTempDir(prefix, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  try {
    return fn(dir);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

function memoryStorage() {
  const items = new Map();
  return {
    items,
    getItem: (key) => (items.has(key) ? items.get(key) : null),
    setItem: (key, value) => items.set(key, String(value)),
  };
}

describe('site i18n helpers', () => {
  it('picks the best supported language', () => {
    const cases = [
      [['fr-CA', 'en'], 'fr'],
      [['zh-TW'], 'zh-TW'],
      [['zh-HK'], 'zh-TW'],
      [['zh-Hant-TW'], 'zh-TW'],
      [['zh'], 'zh-CN'],
      [['zh-SG'], 'zh-CN'],
      [['pt_BR'], 'pt'],
      [['tl-PH'], 'fil'],
      [[null, '', 'xx', 'de-AT'], 'de'],
      [['xx', 'yy'], 'en'],
      [[], 'en'],
    ];
    for (const [candidates, expected] of cases) {
      assert.equal(i18n.resolveLanguage(candidates), expected, JSON.stringify(candidates));
    }
  });

  it('knows which languages are written right to left', () => {
    assert.deepEqual(['ar', 'fa', 'ur', 'en', 'zh-CN', 'unknown'].map(i18n.languageDirection), [
      'rtl',
      'rtl',
      'rtl',
      'ltr',
      'ltr',
      'ltr',
    ]);
  });

  it('prefixes every stored preference with the app name', () => {
    const storage = memoryStorage();
    const preferences = i18n.createPreferences(storage);
    preferences.set('theme', 'dark');
    preferences.set('language', 'ja');
    assert.deepEqual(Object.fromEntries(storage.items), {
      'steem-reblogger-service.theme': 'dark',
      'steem-reblogger-service.language': 'ja',
    });
    assert.equal(preferences.get('theme'), 'dark');
    assert.equal(preferences.get('missing'), null);
  });

  it('keeps working when storage is unavailable', () => {
    const throwing = {
      getItem() {
        throw new Error('denied');
      },
      setItem() {
        throw new Error('denied');
      },
    };
    for (const storage of [throwing, null, undefined]) {
      const preferences = i18n.createPreferences(storage);
      assert.doesNotThrow(() => preferences.set('theme', 'dark'));
      assert.equal(preferences.get('theme'), null);
    }
  });

  it('splits inline code marked with backticks', () => {
    assert.deepEqual(i18n.tokenizeInline('Run `npm start` in `/app`.'), [
      { code: false, text: 'Run ' },
      { code: true, text: 'npm start' },
      { code: false, text: ' in ' },
      { code: true, text: '/app' },
      { code: false, text: '.' },
    ]);
  });

  it('keeps an unbalanced backtick as plain text', () => {
    assert.deepEqual(i18n.tokenizeInline('a `b` c `d'), [
      { code: false, text: 'a ' },
      { code: true, text: 'b' },
      { code: false, text: ' c `d' },
    ]);
  });

  it('renders translations as escaped HTML', () => {
    assert.equal(
      i18n.renderInlineHtml('Use `<b>` & "quotes"'),
      'Use <code>&lt;b&gt;</code> &amp; &quot;quotes&quot;',
    );
  });

  it('falls back to English, then to the key', () => {
    const translate = i18n.createTranslator({ a: 'A' }, { a: 'x', b: 'B' });
    assert.deepEqual(['a', 'b', 'c'].map(translate), ['A', 'B', 'c']);
  });
});

describe('configuration generator', () => {
  const FORM = {
    account: '@ILoveCoding',
    tags: '#Programming, coding coding',
    blacklistTags: 'test',
    blacklist: '',
    whitelist: 'alice bob',
    votePercent: '12.34',
    minReputation: '25',
    maxReblogsPerDay: '20',
    comment: ' Thanks @{author}! ',
    dryRun: false,
  };

  it('builds a configuration that the service accepts', () => {
    const { config, errors } = builder.buildConfig(FORM);
    assert.deepEqual(errors, []);
    assert.deepEqual(config, {
      account: 'ilovecoding',
      tags: ['programming', 'coding'],
      blacklist_tags: ['test'],
      blacklist: [],
      whitelist: ['alice', 'bob'],
      min_reputation: 25,
      max_reblogs_per_day: 20,
      voting_percentage: 1234,
      comment: 'Thanks @{author}!',
      comment_voting_percentage: 500,
      dry_run: false,
      rpc_nodes: [...builder.DEFAULT_RPC_NODES],
    });

    const { config: resolved, warnings } = resolveConfig({
      values: JSON.parse(builder.formatConfig(config)),
      env: { REBLOGGER_POSTING_KEY: TEST_WIF },
    });
    assert.deepEqual(warnings, []);
    assert.equal(resolved.account, 'ilovecoding');
    assert.equal(resolved.voteWeight, 1234);
    assert.deepEqual(resolved.whitelist, ['alice', 'bob']);
  });

  it('treats empty numbers as 0', () => {
    const { config, errors } = builder.buildConfig({
      ...FORM,
      votePercent: '',
      minReputation: ' ',
      maxReblogsPerDay: undefined,
    });
    assert.deepEqual(errors, []);
    assert.equal(config.voting_percentage, 0);
    assert.equal(config.min_reputation, 0);
    assert.equal(config.max_reblogs_per_day, 0);
  });

  it('ignores tags that are empty once normalised, like the service', () => {
    const { config, errors } = builder.buildConfig({
      ...FORM,
      tags: '# coding',
      blacklistTags: '# nsfw',
    });
    assert.deepEqual(errors, []);
    assert.deepEqual(config.tags, ['coding']);
    assert.deepEqual(config.blacklist_tags, ['nsfw']);
    assert.deepEqual(builder.buildConfig({ ...FORM, tags: '#' }).errors, ['tags']);
  });

  it('reports every invalid field', () => {
    const { errors } = builder.buildConfig({
      account: 'ab',
      tags: ' , ',
      blacklist: 'a_b',
      whitelist: 'good-name x',
      votePercent: '101',
      minReputation: '2.5',
      maxReblogsPerDay: '-1',
    });
    assert.deepEqual(errors, [
      'account',
      'tags',
      'blacklist',
      'whitelist',
      'votePercent',
      'minReputation',
      'maxReblogsPerDay',
    ]);
  });

  it('validates account names exactly like the service', () => {
    for (const name of [
      'abc',
      'steem-dev',
      'abc.def',
      'ab',
      'a--bc',
      'Abc',
      '1abc',
      'x'.repeat(17),
    ]) {
      assert.equal(builder.isValidAccountName(name), isValidAccountName(name), name);
    }
  });

  it('suggests the RPC nodes of config.example.json', () => {
    const example = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.example.json'), 'utf8'));
    assert.deepEqual([...builder.DEFAULT_RPC_NODES], example.rpc_nodes);
  });
});

describe('translations', () => {
  const locales = loadLocales(path.join(SITE, 'lang'));

  it('are complete and consistent for every supported language', () => {
    assert.deepEqual(validateLocales(locales), []);
    assert.deepEqual(Object.keys(locales).sort(), i18n.LANGUAGES.map(({ code }) => code).sort());
  });

  it('cover exactly the texts used by the page', () => {
    const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
    const script = fs.readFileSync(path.join(SITE, 'assets', 'app.js'), 'utf8');
    const used = new Set(
      [...html.matchAll(/data-i18n(?:-[a-z-]+)?="([^"]+)"/g)].map(([, key]) => key),
    );
    for (const [, key] of script.matchAll(/translate\('([^']+)'\)/g)) {
      used.add(key);
    }
    for (const field of ['account', 'tags', 'blacklist', 'whitelist']) {
      used.add(`generator.errors.${field}`);
    }
    for (const field of ['votePercent', 'minReputation', 'maxReblogsPerDay']) {
      used.add(`generator.errors.${field}`);
    }
    assert.deepEqual([...used].sort(), Object.keys(locales.en).sort());
  });

  it('detects incomplete or inconsistent translations', () => {
    const languages = [{ code: 'en' }, { code: 'xx' }, { code: 'yy' }];
    const en = { a: 'Run `npm start`', b: 'Hello {author}', c: 'Plain', d: 'Text' };
    const problems = validateLocales(
      {
        en,
        xx: { a: 'Lancez `npm begin`', b: 'Bonjour', c: ' ', d: 'Odd `tick', e: 'extra' },
        zz: en,
      },
      { languages },
    );
    assert.deepEqual(problems, [
      'yy: translation file is missing',
      'xx: "a" must keep the code spans of the English text',
      'xx: "b" must keep the placeholders of the English text',
      'xx: "c" must be a non-empty string',
      'xx: "d" has an unbalanced backtick',
      'xx: unknown key "e"',
      'zz: not a supported language (see LANGUAGES in site/assets/i18n.js)',
    ]);
  });
});

describe('localizeHtml', () => {
  it('fills text content and attributes', () => {
    const html =
      '<title data-i18n="t"></title><p class="x" data-i18n="p">old</p>' +
      '<button data-i18n-aria-label="l" aria-label="">x</button><meta data-i18n-content="d" />' +
      '<input data-i18n-placeholder="d">';
    assert.equal(
      localizeHtml(html, { t: 'Title', p: 'Use `a<b`', l: 'Say "hi"', d: 'Desc' }),
      '<title data-i18n="t">Title</title><p class="x" data-i18n="p">Use <code>a&lt;b</code></p>' +
        '<button data-i18n-aria-label="l" aria-label="Say &quot;hi&quot;">x</button>' +
        '<meta data-i18n-content="d" content="Desc" />' +
        '<input data-i18n-placeholder="d" placeholder="Desc">',
    );
  });

  it('rejects unknown keys', () => {
    assert.throws(
      () => localizeHtml('<p data-i18n="missing"></p>', {}),
      /unknown translation key "missing"/,
    );
  });
});

describe('buildSite', () => {
  let outDir;

  beforeAll(() => {
    outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reblogger-site-'));
  });

  afterAll(() => {
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it('builds the site with English texts and the version', () => {
    const result = buildSite({ outDir, version: VERSION, release: '9.9.9' });
    assert.deepEqual(result, { outDir, version: VERSION.label, languages: 25 });

    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    assert.ok(!html.includes('%%'));
    assert.match(html, /<span id="site-version">2026-12-21 \(abc1234\)<\/span>/);
    assert.match(html, /<p class="release-pill">v9\.9\.9<\/p>/);
    assert.match(html, /<title data-i18n="meta.title">Steem Reblogger Service — documentation</);
    const embedded = html.match(/<script id="i18n-fallback" type="application\/json">([^<]*)</)[1];
    assert.deepEqual(JSON.parse(embedded), loadLocales(path.join(SITE, 'lang')).en);

    assert.deepEqual(JSON.parse(fs.readFileSync(path.join(outDir, 'version.json'), 'utf8')), {
      version: VERSION.label,
      date: VERSION.date,
      commit: VERSION.commit,
      release: '9.9.9',
    });
    assert.ok(fs.existsSync(path.join(outDir, 'lang', 'zh-TW.json')));
    assert.ok(fs.existsSync(path.join(outDir, 'assets', 'app.js')));
    assert.ok(!fs.existsSync(path.join(outDir, 'site.config.json')));
  });

  it('serves translated HTML and reciprocal search metadata without running JavaScript', () => {
    buildSite({ outDir, version: VERSION });
    const catalogs = loadLocales(path.join(SITE, 'lang'));
    const urls = {};
    for (const { code } of i18n.LANGUAGES) {
      urls[code] = code === 'en' ? homepage : `${homepage}${code}/`;
    }

    for (const { code, dir } of i18n.LANGUAGES) {
      const file = path.join(outDir, code === 'en' ? '' : code, 'index.html');
      const [head, body] = fs.readFileSync(file, 'utf8').split('</head>');
      const messages = catalogs[code];
      assert.ok(head.includes(`<html lang="${code}" dir="${dir}"`), code);
      assert.ok(head.includes(`>${i18n.escapeHtml(messages['meta.title'])}</title>`), code);
      for (const name of ['description', 'keywords']) {
        const text = i18n.escapeHtml(messages[`meta.${name}`]);
        assert.ok(head.includes(`<meta name="${name}" content="${text}"`), `${code}: ${name}`);
      }
      assert.ok(
        body.includes(`>${i18n.renderInlineHtml(messages['quickStart.title'])}</h2>`),
        code,
      );
      assert.ok(body.includes(`>${i18n.renderInlineHtml(messages['hero.tagline'])}</p>`), code);
      const canonicals = head.matchAll(/<link rel="canonical" href="([^"]+)"/g);
      assert.deepEqual(
        Array.from(canonicals, ([, url]) => url),
        [urls[code]],
        code,
      );
      const alternates = head.matchAll(/<link rel="alternate" hreflang="([^"]+)" href="([^"]+)"/g);
      assert.deepEqual(Object.fromEntries(Array.from(alternates, ([, lang, url]) => [lang, url])), {
        ...urls,
        'x-default': homepage,
      });
      const links = body.matchAll(/<a href="([^"]+)" lang="([^"]+)"/g);
      assert.deepEqual(
        Object.fromEntries(
          Array.from(links, ([, href, lang]) => [lang, new URL(href, urls[code]).href]),
        ),
        urls,
      );

      const css = head.match(/<link rel="stylesheet" href="([^"]+)"/)[1];
      const script = head.match(/<script src="([^"]+app\.js)"/)[1];
      assert.equal(new URL(css, urls[code]).href, `${homepage}assets/styles.css`);
      assert.equal(new URL(script, urls[code]).href, `${homepage}assets/app.js`);
    }
  });

  it('lists the canonical URL of every language page in sitemap.xml', () => {
    buildSite({ outDir, version: VERSION });
    const sitemap = fs.readFileSync(path.join(outDir, 'sitemap.xml'), 'utf8');
    assert.ok(sitemap.startsWith('<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns='));
    assert.deepEqual(
      Array.from(sitemap.matchAll(/<loc>([^<]+)<\/loc>/g), ([, url]) => url),
      i18n.LANGUAGES.map(({ code }) => (code === 'en' ? homepage : `${homepage}${code}/`)),
    );
  });

  it('adds the enabled Google tags and the matching privacy answers', () => {
    buildSite({
      outDir,
      version: VERSION,
      siteConfig: {
        analytics: { enabled: true, src: 'https://example.com/ga.js' },
        adsense: { enabled: true, client: 'ca-pub-0123456789012345' },
      },
    });
    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    assert.match(html, /\n {4}<script async src="https:\/\/example\.com\/ga\.js"><\/script>\n/);
    assert.ok(
      html.includes(
        '<script async src="https://pagead2.googlesyndication.com/pagead/js/adsbygoogle.js' +
          '?client=ca-pub-0123456789012345" crossorigin="anonymous"></script>',
      ),
    );
    assert.deepEqual(privacyAnswers(html), [
      'faq.privacy.analytics',
      'faq.privacy.adsense',
      'faq.privacy.optOut',
    ]);
    assert.ok(
      html.includes('<a href="https://myadcenter.google.com/" data-i18n="faq.privacy.optOut"'),
    );
    assert.ok(!html.includes('data-if'));
  });

  it('leaves out the disabled tags', () => {
    buildSite({ outDir, version: VERSION, siteConfig: NO_TAGS });
    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    assert.ok(!/<script async|%%/.test(html));
    assert.deepEqual(privacyAnswers(html), ['faq.privacy.answer']);
  });

  it('refuses to build with broken translations', () => {
    const sourceDir = fs.mkdtempSync(path.join(os.tmpdir(), 'reblogger-site-src-'));
    try {
      fs.cpSync(SITE, sourceDir, { recursive: true });
      fs.rmSync(path.join(sourceDir, 'lang', 'ko.json'));
      assert.throws(
        () => buildSite({ sourceDir, outDir: path.join(sourceDir, 'out'), version: VERSION }),
        /Invalid translations:\n {2}- ko: translation file is missing/,
      );
    } finally {
      fs.rmSync(sourceDir, { recursive: true, force: true });
    }
  });

  it('reports translation files that are not valid JSON', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'reblogger-locales-'));
    try {
      fs.writeFileSync(path.join(dir, 'en.json'), '{ broken');
      assert.throws(() => loadLocales(dir), /^Error: en\.json: /);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('loadSiteConfig', () => {
  it('disables the tags without a configuration file', () => {
    withTempDir('reblogger-site-config-', (dir) => assert.deepEqual(loadSiteConfig(dir), NO_TAGS));
  });

  it('accepts only well-formed script URLs and publisher IDs', () => {
    withTempDir('reblogger-site-config-', (dir) => {
      const write = (config) =>
        fs.writeFileSync(path.join(dir, 'site.config.json'), JSON.stringify(config));
      const valid = {
        analytics: { enabled: true, src: 'https://example.com/ga.js' },
        adsense: { enabled: false, client: '' },
      };
      write(valid);
      assert.deepEqual(loadSiteConfig(dir), valid);

      write({
        analytics: { enabled: true, src: 'https://example.com/"><script>' },
        adsense: { enabled: 'yes', client: 'ca-pub-0123456789012345' },
      });
      assert.throws(
        () => loadSiteConfig(dir),
        new RegExp(
          'Invalid site\\.config\\.json:\n {2}- "analytics\\.src" must look like https://example\\.com/analytics\\.js' +
            '\n {2}- "adsense\\.enabled" must be true or false$',
        ),
      );

      fs.writeFileSync(path.join(dir, 'site.config.json'), '{ broken');
      assert.throws(() => loadSiteConfig(dir), /^Error: site\.config\.json: /);
    });
  });

  it('rejects unknown conditions in the page', () => {
    assert.throws(
      () => applyConditions('  <p data-if="sometimes"></p>\n', {}),
      /unknown condition data-if="sometimes"/,
    );
  });
});

describe('siteVersion', () => {
  it('uses the date and the hash of the last commit', () => {
    assert.deepEqual(siteVersion({ git: () => '2026-12-21 abc1234' }), VERSION);
  });

  it('falls back to today and GITHUB_SHA outside of a git checkout', () => {
    const options = {
      git: () => {
        throw new Error('not a git repository');
      },
      now: () => new Date('2026-12-21T05:00:00Z'),
    };
    assert.equal(
      siteVersion({ ...options, env: { GITHUB_SHA: 'deadbeefcafe' } }).label,
      '2026-12-21 (deadbee)',
    );
    assert.equal(siteVersion({ ...options, env: {} }).label, '2026-12-21 (dev)');
  });
});
