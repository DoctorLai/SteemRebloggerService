'use strict';

// Wires up the documentation page: translations, language and theme
// preferences, copy buttons and the configuration generator. The page is
// pre-rendered in English, so it stays readable if this script fails.
(function main() {
  const i18n = window.SteemRebloggerI18n;
  const builder = window.SteemRebloggerConfigBuilder;
  const LOCALIZED_ATTRIBUTES = ['aria-label', 'title', 'placeholder', 'content'];
  const COPY_FEEDBACK_MS = 2000;

  const root = document.documentElement;
  const languageSelect = document.getElementById('language-select');
  const themeToggle = document.getElementById('theme-toggle');
  const form = document.getElementById('generator-form');
  const output = document.getElementById('generator-output');
  const errorList = document.getElementById('generator-errors');
  const copyButton = document.getElementById('generator-copy');
  const downloadButton = document.getElementById('generator-download');

  const preferences = i18n.createPreferences(localStorageOrNull());
  const catalogs = new Map();
  // The build embeds the English catalog, so English works offline and the
  // texts created by this script are right before any file is fetched.
  const fallbackCatalog = readEmbeddedCatalog();
  if (Object.keys(fallbackCatalog).length > 0) {
    catalogs.set(i18n.DEFAULT_LANGUAGE, Promise.resolve(fallbackCatalog));
  }
  let translate = i18n.createTranslator(fallbackCatalog);
  let generatorErrors = [];

  function localStorageOrNull() {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  function readEmbeddedCatalog() {
    try {
      return JSON.parse(document.getElementById('i18n-fallback').textContent);
    } catch {
      return {};
    }
  }

  function loadCatalog(code) {
    if (!catalogs.has(code)) {
      const request = fetch(`lang/${code}.json`).then((response) => {
        if (!response.ok) {
          throw new Error(`HTTP ${response.status}`);
        }
        return response.json();
      });
      request.catch(() => catalogs.delete(code));
      catalogs.set(code, request);
    }
    return catalogs.get(code);
  }

  function renderInline(element, text) {
    element.replaceChildren(
      ...i18n.tokenizeInline(text).map((token) => {
        if (!token.code) {
          return document.createTextNode(token.text);
        }
        const code = document.createElement('code');
        code.textContent = token.text;
        return code;
      }),
    );
  }

  function applyTranslations() {
    for (const element of document.querySelectorAll('[data-i18n]')) {
      renderInline(element, translate(element.dataset.i18n));
    }
    for (const attribute of LOCALIZED_ATTRIBUTES) {
      for (const element of document.querySelectorAll(`[data-i18n-${attribute}]`)) {
        element.setAttribute(attribute, translate(element.getAttribute(`data-i18n-${attribute}`)));
      }
    }
    renderGeneratorErrors();
  }

  let languageRequest = 0;

  async function setLanguage(code, { remember }) {
    const request = ++languageRequest;
    let catalog;
    let fallback;
    try {
      [catalog, fallback] = await Promise.all([
        loadCatalog(code),
        loadCatalog(i18n.DEFAULT_LANGUAGE),
      ]);
    } catch {
      // Offline or missing file: keep the current (pre-rendered) texts.
      if (request === languageRequest) {
        languageSelect.value = root.lang;
      }
      return;
    }
    if (request !== languageRequest) {
      return; // Another language was chosen while this one was loading.
    }
    translate = i18n.createTranslator(catalog, fallback);
    root.lang = code;
    root.dir = i18n.languageDirection(code);
    languageSelect.value = code;
    applyTranslations();
    if (remember) {
      preferences.set('language', code);
      const url = new URL(window.location.href);
      url.searchParams.set('lang', code);
      window.history.replaceState(null, '', url);
    }
  }

  function setTheme(theme, { remember }) {
    root.dataset.theme = theme;
    themeToggle.setAttribute('aria-pressed', String(theme === 'dark'));
    if (remember) {
      preferences.set('theme', theme);
    }
  }

  async function copyText(text, button) {
    try {
      await navigator.clipboard.writeText(text);
    } catch {
      // The clipboard API is unavailable (e.g. insecure context); the text can still be selected.
      return;
    }
    button.textContent = translate('common.copied');
    setTimeout(() => {
      button.textContent = translate('common.copy');
    }, COPY_FEEDBACK_MS);
  }

  function addCopyButtons() {
    for (const block of document.querySelectorAll('pre > code')) {
      if (block === output) {
        continue;
      }
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'copy-button';
      button.dataset.i18n = 'common.copy';
      button.textContent = translate('common.copy');
      button.addEventListener('click', () => copyText(block.textContent, button));
      block.parentElement.classList.add('has-copy-button');
      block.parentElement.append(button);
    }
  }

  function readForm() {
    const data = new FormData(form);
    const text = (name) => String(data.get(name) ?? '');
    // Browsers report unparsable input in a number field as '', which would mean 0.
    const number = (name) => (form.elements[name].validity.badInput ? 'NaN' : text(name));
    return {
      account: text('account'),
      tags: text('tags'),
      blacklistTags: text('blacklistTags'),
      blacklist: text('blacklist'),
      whitelist: text('whitelist'),
      votePercent: number('votePercent'),
      minReputation: number('minReputation'),
      maxReblogsPerDay: number('maxReblogsPerDay'),
      comment: text('comment'),
      dryRun: data.get('dryRun') === 'on',
    };
  }

  function renderGeneratorErrors() {
    errorList.replaceChildren(
      ...generatorErrors.map((field) => {
        const item = document.createElement('li');
        item.textContent = translate(`generator.errors.${field}`);
        return item;
      }),
    );
    const invalid = generatorErrors.length > 0;
    copyButton.disabled = invalid;
    downloadButton.disabled = invalid;
  }

  function updateGenerator() {
    const { config, errors } = builder.buildConfig(readForm());
    generatorErrors = errors;
    output.textContent = errors.length ? '' : builder.formatConfig(config);
    for (const element of form.elements) {
      if (element.name) {
        element.setAttribute('aria-invalid', String(errors.includes(element.name)));
      }
    }
    renderGeneratorErrors();
  }

  function downloadConfig() {
    const url = URL.createObjectURL(new Blob([output.textContent], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'config.json';
    document.body.append(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url), 0);
  }

  for (const language of i18n.LANGUAGES) {
    const option = new Option(language.name, language.code);
    option.lang = language.code;
    languageSelect.append(option);
  }
  languageSelect.addEventListener('change', () =>
    setLanguage(languageSelect.value, { remember: true }),
  );

  setTheme(root.dataset.theme === 'dark' ? 'dark' : 'light', { remember: false });
  themeToggle.addEventListener('click', () =>
    setTheme(root.dataset.theme === 'dark' ? 'light' : 'dark', { remember: true }),
  );
  window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', (event) => {
    if (!preferences.get('theme')) {
      setTheme(event.matches ? 'dark' : 'light', { remember: false });
    }
  });

  form.addEventListener('input', updateGenerator);
  form.addEventListener('submit', (event) => event.preventDefault());
  copyButton.addEventListener('click', () => copyText(output.textContent, copyButton));
  downloadButton.addEventListener('click', downloadConfig);

  addCopyButtons();
  updateGenerator();
  setLanguage(
    i18n.resolveLanguage([
      new URL(window.location.href).searchParams.get('lang'),
      preferences.get('language'),
      ...(navigator.languages ?? [navigator.language]),
    ]),
    { remember: false },
  );
})();
