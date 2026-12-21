'use strict';

// The build renders the page in its own language. Only interactive controls
// need messages at runtime.
(function main() {
  const i18n = window.SteemRebloggerI18n;
  const builder = window.SteemRebloggerConfigBuilder;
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
  const requested = i18n.resolveLanguage([
    new URL(window.location.href).searchParams.get('lang'),
    root.lang === i18n.DEFAULT_LANGUAGE ? null : root.lang,
    preferences.get('language'),
    ...(navigator.languages ?? [navigator.language]),
  ]);
  if (requested !== root.lang) {
    openLanguage(requested);
    return;
  }
  const translate = i18n.createTranslator(
    JSON.parse(document.getElementById('i18n-fallback').textContent),
  );
  const draftKey = i18n.storageKey('generator');

  function localStorageOrNull() {
    try {
      return window.localStorage;
    } catch {
      return null;
    }
  }

  function openLanguage(code) {
    const url = new URL(i18n.languagePath(code, root.lang), window.location.href);
    url.search = window.location.search;
    url.hash = window.location.hash;
    url.searchParams.delete('lang');
    // At the root, keep an explicit English choice even if storage is blocked.
    if (code === i18n.DEFAULT_LANGUAGE && preferences.get('language') !== code) {
      url.searchParams.set('lang', code);
    }
    window.location.replace(url);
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
    const number = (name) => {
      const { badInput, customError } = form.elements[name].validity;
      return badInput || customError ? 'NaN' : text(name);
    };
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

  function renderGeneratorErrors(errors) {
    errorList.replaceChildren(
      ...errors.map((field) => {
        const item = document.createElement('li');
        item.textContent = translate(`generator.errors.${field}`);
        return item;
      }),
    );
    const invalid = errors.length > 0;
    copyButton.disabled = invalid;
    downloadButton.disabled = invalid;
  }

  function updateGenerator() {
    const { config, errors } = builder.buildConfig(readForm());
    output.textContent = errors.length ? '' : builder.formatConfig(config);
    for (const element of form.elements) {
      if (element.name) {
        element.setAttribute('aria-invalid', String(errors.includes(element.name)));
      }
    }
    renderGeneratorErrors(errors);
  }

  // Carry edits across a language change without putting form values in the URL.
  function restoreGenerator() {
    let draft;
    try {
      draft = sessionStorage.getItem(draftKey);
      if (!draft) {
        return;
      }
      sessionStorage.removeItem(draftKey);
    } catch {
      return; // Storage is optional.
    }
    const values = new URLSearchParams(draft);
    for (const field of form.elements) {
      const value = values.get(field.name);
      if (value === null) {
        continue;
      }
      if (field.type === 'checkbox') {
        field.checked = value === 'true';
      } else if (field.type === 'number' && value === 'NaN') {
        // Browsers cannot restore a partial number such as "20e". Require a correction.
        field.value = '';
        field.setCustomValidity(translate(`generator.errors.${field.name}`));
        field.addEventListener('input', () => field.setCustomValidity(''), { once: true });
      } else {
        field.value = value;
      }
    }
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
  languageSelect.value = root.lang;
  languageSelect.hidden = false;
  languageSelect.addEventListener('change', () => {
    const code = languageSelect.value;
    preferences.set('language', code);
    const draft = new URLSearchParams(readForm());
    try {
      sessionStorage.setItem(draftKey, draft.toString());
    } catch {
      // A storage restriction should not prevent navigation.
    }
    openLanguage(code);
  });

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
  restoreGenerator();
  updateGenerator();
})();
