'use strict';

// Internationalisation helpers for the documentation site. Pure functions,
// shared by the browser (window.SteemRebloggerI18n) and the Node.js build
// script and tests (module.exports).
(function expose(root, build) {
  const api = build();
  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  } else {
    root.SteemRebloggerI18n = api;
  }
})(globalThis, () => {
  /** Prefix of every localStorage key written by the site. */
  const APP_NAME = 'steem-reblogger-service';
  const DEFAULT_LANGUAGE = 'en';

  /** Supported languages; each has a translation file in `lang/<code>.json`. */
  const LANGUAGES = Object.freeze(
    [
      { code: 'en', name: 'English' },
      { code: 'zh-CN', name: '简体中文' },
      { code: 'zh-TW', name: '繁體中文' },
      { code: 'es', name: 'Español' },
      { code: 'hi', name: 'हिन्दी' },
      { code: 'ar', name: 'العربية', dir: 'rtl' },
      { code: 'bn', name: 'বাংলা' },
      { code: 'pt', name: 'Português' },
      { code: 'ru', name: 'Русский' },
      { code: 'ja', name: '日本語' },
      { code: 'de', name: 'Deutsch' },
      { code: 'fr', name: 'Français' },
      { code: 'ko', name: '한국어' },
      { code: 'it', name: 'Italiano' },
      { code: 'tr', name: 'Türkçe' },
      { code: 'vi', name: 'Tiếng Việt' },
      { code: 'id', name: 'Bahasa Indonesia' },
      { code: 'pl', name: 'Polski' },
      { code: 'nl', name: 'Nederlands' },
      { code: 'uk', name: 'Українська' },
      { code: 'fa', name: 'فارسی', dir: 'rtl' },
      { code: 'th', name: 'ไทย' },
      { code: 'ur', name: 'اردو', dir: 'rtl' },
      { code: 'ms', name: 'Bahasa Melayu' },
      { code: 'fil', name: 'Filipino' },
    ].map((language) => Object.freeze({ dir: 'ltr', ...language })),
  );

  function findLanguage(code) {
    const lower = code.toLowerCase();
    return LANGUAGES.find((language) => language.code.toLowerCase() === lower);
  }

  /**
   * Picks the first supported language from a list of BCP 47 tags, e.g. the
   * `?lang=` parameter, the saved preference and `navigator.languages`.
   * Chinese variants map to Simplified or Traditional Chinese.
   *
   * @param {Array<string | null | undefined>} candidates in order of preference.
   * @returns {string} a supported language code.
   */
  function resolveLanguage(candidates) {
    for (const candidate of candidates) {
      if (typeof candidate !== 'string' || candidate.trim() === '') {
        continue;
      }
      const tag = candidate.trim().replace(/_/g, '-').toLowerCase();
      const exact = findLanguage(tag);
      if (exact) {
        return exact.code;
      }
      const [base] = tag.split('-');
      if (base === 'zh') {
        return /^zh-(tw|hk|mo|hant)\b/.test(tag) ? 'zh-TW' : 'zh-CN';
      }
      const match = findLanguage(base === 'tl' ? 'fil' : base);
      if (match) {
        return match.code;
      }
    }
    return DEFAULT_LANGUAGE;
  }

  /** @returns {'ltr' | 'rtl'} the writing direction of a supported language. */
  function languageDirection(code) {
    return findLanguage(code)?.dir ?? 'ltr';
  }

  /** Relative path between language pages, including on a GitHub Pages project site. */
  function languagePath(code, from = DEFAULT_LANGUAGE) {
    const root = from === DEFAULT_LANGUAGE ? './' : '../';
    return code === DEFAULT_LANGUAGE ? root : `${root}${code}/`;
  }

  /** @returns {string} the localStorage key for a site preference. */
  function storageKey(name) {
    return `${APP_NAME}.${name}`;
  }

  /**
   * Wraps a Storage (e.g. localStorage) so that every key is prefixed with the
   * app name. Errors (private browsing, disabled storage) are ignored.
   *
   * @param {Storage | null | undefined} storage
   */
  function createPreferences(storage) {
    return {
      get(name) {
        try {
          return storage?.getItem(storageKey(name)) ?? null;
        } catch {
          return null;
        }
      },
      set(name, value) {
        try {
          storage?.setItem(storageKey(name), value);
        } catch {
          // Preferences are a convenience; the site works without them.
        }
      },
    };
  }

  /**
   * Splits a translated string into text and inline code, which translations
   * mark with backticks: "Run `npm start`" -> text "Run ", code "npm start".
   *
   * @param {string} text
   * @returns {Array<{ code: boolean, text: string }>}
   */
  function tokenizeInline(text) {
    const parts = String(text).split('`');
    if (parts.length % 2 === 0) {
      // Unbalanced backtick: keep the last one, and the text after it, as plain text.
      const rest = parts.pop();
      parts[parts.length - 1] += `\`${rest}`;
    }
    return parts
      .map((part, index) => ({ code: index % 2 === 1, text: part }))
      .filter((token) => token.text !== '');
  }

  /** Escapes text for safe use in HTML content and attribute values. */
  function escapeHtml(text) {
    return String(text)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  /** Renders a translated string as HTML, turning backticks into `<code>`. */
  function renderInlineHtml(text) {
    return tokenizeInline(text)
      .map((token) =>
        token.code ? `<code>${escapeHtml(token.text)}</code>` : escapeHtml(token.text),
      )
      .join('');
  }

  /**
   * @param {Record<string, string>} messages the selected language.
   * @param {Record<string, string>} [fallback] messages used for missing keys.
   * @returns {(key: string) => string}
   */
  function createTranslator(messages, fallback = {}) {
    return (key) => messages[key] ?? fallback[key] ?? key;
  }

  return {
    APP_NAME,
    DEFAULT_LANGUAGE,
    LANGUAGES,
    createPreferences,
    createTranslator,
    escapeHtml,
    languageDirection,
    languagePath,
    renderInlineHtml,
    resolveLanguage,
    storageKey,
    tokenizeInline,
  };
});
