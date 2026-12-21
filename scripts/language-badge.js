#!/usr/bin/env node
'use strict';

// Turns the output of the GitHub languages API
// (GET /repos/{owner}/{repo}/languages, bytes per language) into a
// shields.io endpoint badge showing the share of one language:
//
//   node scripts/language-badge.js languages.json [Language] > badge.json

const fs = require('node:fs');

/**
 * @param {Record<string, number>} languages bytes of code per language.
 * @param {string} [language]
 * @returns {{ schemaVersion: 1, label: string, message: string, color: string, namedLogo: string }}
 */
function languageBadge(languages, language = 'JavaScript') {
  const total = Object.values(languages).reduce((sum, bytes) => sum + bytes, 0);
  const share = total > 0 ? ((languages[language] ?? 0) / total) * 100 : 0;
  return {
    schemaVersion: 1,
    label: language,
    message: `${share.toFixed(1)}%`,
    color: 'f1e05a',
    namedLogo: language.toLowerCase(),
  };
}

if (require.main === module) {
  const [file, language] = process.argv.slice(2);
  try {
    const languages = JSON.parse(fs.readFileSync(file ?? 0, 'utf8'));
    process.stdout.write(`${JSON.stringify(languageBadge(languages, language))}\n`);
  } catch (err) {
    process.stderr.write(`${err.message}\n`);
    process.exitCode = 1;
  }
}

module.exports = { languageBadge };
