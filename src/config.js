'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { normalizeTag } = require('./filters');
const { LOG_FORMATS, LOG_LEVELS } = require('./logger');

const DEFAULT_CONFIG_FILE = 'config.json';
const CONFIG_FILE_ENV = 'REBLOGGER_CONFIG';
const POSTING_KEY_FILE_ENV = 'REBLOGGER_POSTING_KEY_FILE';
const ENV_PREFIX = 'REBLOGGER_';
const MAX_VOTE_WEIGHT = 10_000;
const MAX_PORT = 65_535;
const MAX_REPUTATION = 100;
const MAX_DAILY_LIMIT = 10_000;
const DEFAULT_RPC_NODES = Object.freeze(['https://api.steemit.com']);

const WIF_PATTERN = /^5[HJK][1-9A-HJ-NP-Za-km-z]{49}$/;
const ACCOUNT_SEGMENT_PATTERN = /^[a-z][a-z0-9-]*[a-z0-9]$/;
const TRUE_VALUES = new Set(['true', '1', 'yes', 'on']);
const FALSE_VALUES = new Set(['false', '0', 'no', 'off']);

/** Raised when the configuration is missing, unreadable or invalid. */
class ConfigError extends Error {
  /**
   * @param {string} message
   * @param {string[]} [problems] individual validation problems.
   */
  constructor(message, problems = []) {
    super(
      problems.length > 0
        ? `${message}\n${problems.map((problem) => `  - ${problem}`).join('\n')}`
        : message,
    );
    this.name = 'ConfigError';
    this.problems = problems;
  }
}

// Value parsers return the normalised value or throw an Error whose message
// completes the sentence "<setting> ...".

function parseString(value) {
  if (typeof value !== 'string') {
    throw new Error('must be a string');
  }
  return value;
}

function parseList(value) {
  const items = typeof value === 'string' ? value.split(',') : value;
  if (!Array.isArray(items) || items.some((item) => typeof item !== 'string')) {
    throw new Error('must be a list of strings');
  }
  return items.map((item) => item.trim()).filter((item) => item !== '');
}

function unique(values) {
  return [...new Set(values)];
}

/**
 * Checks a Steem account name: 3-16 characters made of dot-separated
 * segments that start with a letter, end with a letter or digit, contain only
 * lower-case letters, digits and single dashes, and are at least 3 characters.
 *
 * @param {string} name
 * @returns {boolean}
 */
function isValidAccountName(name) {
  return (
    name.length >= 3 &&
    name.length <= 16 &&
    name
      .split('.')
      .every(
        (segment) =>
          segment.length >= 3 && ACCOUNT_SEGMENT_PATTERN.test(segment) && !segment.includes('--'),
      )
  );
}

function parseAccount(value) {
  const name = parseString(value).trim().replace(/^@/, '').toLowerCase();
  if (!isValidAccountName(name)) {
    throw new Error(`contains "${value}", which is not a valid Steem account name`);
  }
  return name;
}

function parseAccountList(value) {
  return unique(parseList(value).map(parseAccount));
}

function parseTagList(value) {
  return unique(
    parseList(value)
      .map(normalizeTag)
      .filter((tag) => tag !== ''),
  );
}

function parseUrlList(value) {
  return unique(
    parseList(value).map((item) => {
      let url;
      try {
        url = new URL(item);
      } catch {
        throw new Error(`contains "${item}", which is not a valid URL`);
      }
      if (url.protocol !== 'http:' && url.protocol !== 'https:') {
        throw new Error(
          `contains "${item}", but only http:// and https:// endpoints are supported`,
        );
      }
      return item;
    }),
  );
}

function toNumber(value) {
  if (typeof value === 'number') {
    return value;
  }
  if (typeof value === 'string' && value.trim() !== '') {
    return Number(value);
  }
  return Number.NaN;
}

function integerInRange(min, max, hint) {
  return (value) => {
    const number = toNumber(value);
    if (!Number.isInteger(number) || number < min || number > max) {
      throw new Error(`must be an integer between ${min} and ${max}${hint}`);
    }
    return number;
  };
}

const parseWeight = integerInRange(0, MAX_VOTE_WEIGHT, ' (10000 = 100%)');
const parsePort = integerInRange(0, MAX_PORT, ' (0 disables it)');
const parseReputation = integerInRange(0, MAX_REPUTATION, ' (0 disables the check)');
const parseDailyLimit = integerInRange(0, MAX_DAILY_LIMIT, ' (0 means unlimited)');

function parseSeconds(value) {
  const number = toNumber(value);
  if (!Number.isFinite(number) || number < 0) {
    throw new Error('must be a number of seconds >= 0');
  }
  return number;
}

function parseBoolean(value) {
  if (typeof value === 'boolean') {
    return value;
  }
  if (typeof value === 'string') {
    const normalized = value.trim().toLowerCase();
    if (TRUE_VALUES.has(normalized)) {
      return true;
    }
    if (FALSE_VALUES.has(normalized)) {
      return false;
    }
  }
  throw new Error('must be true or false');
}

function oneOf(choices) {
  return (value) => {
    const choice = typeof value === 'string' ? value.trim().toLowerCase() : value;
    if (!choices.includes(choice)) {
      throw new Error(`must be one of: ${choices.join(', ')}`);
    }
    return choice;
  };
}

function parsePostingKey(value) {
  const key = parseString(value).trim();
  // Never echo the value back: it is a secret.
  if (!WIF_PATTERN.test(key)) {
    throw new Error('is not a valid private key in WIF format (51 characters starting with "5")');
  }
  return key;
}

/**
 * The configuration schema. `key` is the name used in `config.json`; the
 * matching environment variable is `REBLOGGER_` followed by the upper-cased
 * key (e.g. `voting_percentage` -> `REBLOGGER_VOTING_PERCENTAGE`).
 */
const FIELDS = Object.freeze([
  { key: 'account', property: 'account', parse: parseAccount, required: true },
  {
    key: 'posting_key',
    property: 'postingKey',
    parse: parsePostingKey,
    default: null,
    emptyIsUnset: true,
  },
  { key: 'rpc_nodes', property: 'rpcNodes', parse: parseUrlList, default: DEFAULT_RPC_NODES },
  { key: 'tags', property: 'tags', parse: parseTagList, required: true },
  { key: 'blacklist', property: 'blacklist', parse: parseAccountList, default: [] },
  { key: 'blacklist_tags', property: 'blacklistTags', parse: parseTagList, default: [] },
  { key: 'whitelist', property: 'whitelist', parse: parseAccountList, default: [] },
  { key: 'min_reputation', property: 'minReputation', parse: parseReputation, default: 0 },
  {
    key: 'max_reblogs_per_day',
    property: 'maxReblogsPerDay',
    parse: parseDailyLimit,
    default: 0,
  },
  { key: 'voting_percentage', property: 'voteWeight', parse: parseWeight, default: 0 },
  { key: 'comment', property: 'comment', parse: parseString, default: '' },
  {
    key: 'comment_blacklist',
    property: 'commentBlacklist',
    parse: parseAccountList,
    default: [],
  },
  {
    key: 'comment_voting_percentage',
    property: 'commentVoteWeight',
    parse: parseWeight,
    default: 500,
  },
  { key: 'interval', property: 'intervalSeconds', parse: parseSeconds, default: 3 },
  { key: 'dry_run', property: 'dryRun', parse: parseBoolean, default: false },
  { key: 'log_level', property: 'logLevel', parse: oneOf(LOG_LEVELS), default: 'info' },
  { key: 'log_format', property: 'logFormat', parse: oneOf(LOG_FORMATS), default: 'text' },
  { key: 'health_port', property: 'healthPort', parse: parsePort, default: 0 },
]);

const KNOWN_KEYS = new Set(FIELDS.map((field) => field.key));

/**
 * @param {string} key a configuration file key.
 * @returns {string} the environment variable that overrides it.
 */
function envName(key) {
  return `${ENV_PREFIX}${key.toUpperCase()}`;
}

/**
 * @typedef {object} Config
 * @property {string} account
 * @property {string | null} postingKey
 * @property {readonly string[]} rpcNodes
 * @property {readonly string[]} tags
 * @property {readonly string[]} blacklist
 * @property {readonly string[]} blacklistTags
 * @property {readonly string[]} whitelist when not empty, only these authors are reblogged.
 * @property {number} minReputation minimum author reputation score; 0 disables the check.
 * @property {number} maxReblogsPerDay maximum posts handled per rolling 24 hours; 0 means unlimited.
 * @property {number} voteWeight vote weight in basis points (10000 = 100%).
 * @property {string} comment
 * @property {readonly string[]} commentBlacklist
 * @property {number} commentVoteWeight
 * @property {number} intervalSeconds
 * @property {boolean} dryRun
 * @property {string} logLevel
 * @property {string} logFormat
 * @property {number} healthPort
 */

function pickRawValue(field, fileValues, env, overrides) {
  let source = `"${field.key}"`;
  let raw = fileValues[field.key];
  const envValue = env[envName(field.key)];
  if (overrides[field.property] !== undefined) {
    raw = overrides[field.property];
  } else if (envValue !== undefined && envValue !== '') {
    source = envName(field.key);
    raw = envValue;
  }
  if (field.emptyIsUnset && typeof raw === 'string' && raw.trim() === '') {
    raw = undefined;
  }
  return { source, raw };
}

/**
 * Builds a validated, frozen configuration. Values are taken from (in
 * increasing order of precedence) built-in defaults, the parsed config file,
 * `REBLOGGER_*` environment variables and `overrides`.
 *
 * @param {object} [options]
 * @param {Record<string, unknown>} [options.values] contents of the config file.
 * @param {Record<string, string | undefined>} [options.env] environment variables.
 * @param {Partial<Config>} [options.overrides] values keyed by property name, e.g. from CLI flags.
 * @returns {{ config: Readonly<Config>, warnings: string[] }}
 * @throws {ConfigError} listing every problem found.
 */
function resolveConfig({ values = {}, env = {}, overrides = {} } = {}) {
  const problems = [];
  const warnings = [];
  const fileValues = { ...values };

  if ('rpc_node' in fileValues) {
    if ('rpc_nodes' in fileValues) {
      warnings.push('"rpc_node" is ignored because "rpc_nodes" is also set');
    } else {
      fileValues.rpc_nodes = [fileValues.rpc_node];
    }
    delete fileValues.rpc_node;
  }
  for (const key of Object.keys(fileValues)) {
    if (!KNOWN_KEYS.has(key)) {
      warnings.push(`Unknown configuration key "${key}" is ignored`);
    }
  }

  const config = {};
  for (const field of FIELDS) {
    const { source, raw } = pickRawValue(field, fileValues, env, overrides);
    if (raw === undefined || raw === null) {
      if (field.required) {
        problems.push(
          `"${field.key}" is required (set it in the config file or ${envName(field.key)})`,
        );
      }
      config[field.property] = field.default;
      continue;
    }
    try {
      config[field.property] = field.parse(raw);
    } catch (err) {
      problems.push(`${source} ${err.message}`);
    }
  }

  if (config.tags?.length === 0) {
    problems.push('"tags" must contain at least one tag');
  }
  if (config.rpcNodes?.length === 0) {
    problems.push('"rpc_nodes" must contain at least one RPC node');
  }
  if (config.postingKey === null && config.dryRun === false) {
    problems.push(
      `"posting_key" is required unless dry_run is enabled (set it in the config file, ${envName(
        'posting_key',
      )} or ${POSTING_KEY_FILE_ENV})`,
    );
  }
  if (problems.length > 0) {
    throw new ConfigError('Invalid configuration:', problems);
  }

  for (const value of Object.values(config)) {
    if (Array.isArray(value)) {
      Object.freeze(value);
    }
  }
  return { config: Object.freeze(config), warnings };
}

function readConfigFile(filePath, required) {
  let text;
  try {
    text = fs.readFileSync(filePath, 'utf8');
  } catch (err) {
    if (err.code === 'ENOENT') {
      if (!required) {
        return null;
      }
      throw new ConfigError(`Configuration file not found: ${filePath}`);
    }
    throw new ConfigError(`Cannot read configuration file ${filePath}: ${err.message}`);
  }
  let values;
  try {
    values = JSON.parse(text);
  } catch (err) {
    throw new ConfigError(`Configuration file ${filePath} is not valid JSON: ${err.message}`);
  }
  if (values === null || typeof values !== 'object' || Array.isArray(values)) {
    throw new ConfigError(`Configuration file ${filePath} must contain a JSON object`);
  }
  return values;
}

function withPostingKeyFile(env, cwd) {
  const keyFile = env[POSTING_KEY_FILE_ENV];
  if (!keyFile || env[envName('posting_key')]) {
    return env;
  }
  const filePath = path.resolve(cwd, keyFile);
  try {
    return { ...env, [envName('posting_key')]: fs.readFileSync(filePath, 'utf8').trim() };
  } catch (err) {
    throw new ConfigError(`Cannot read ${POSTING_KEY_FILE_ENV} (${filePath}): ${err.message}`);
  }
}

/**
 * Loads the configuration from a JSON file and the environment.
 *
 * The file is `options.file`, else `$REBLOGGER_CONFIG`, else `./config.json`.
 * An explicitly chosen file must exist; the default one is optional so the
 * service can be configured through environment variables alone.
 *
 * @param {object} [options]
 * @param {string} [options.file]
 * @param {Record<string, string | undefined>} [options.env]
 * @param {Partial<Config>} [options.overrides]
 * @param {string} [options.cwd] base directory for relative paths.
 * @returns {{ config: Readonly<Config>, warnings: string[], file: string | null }}
 * @throws {ConfigError}
 */
function loadConfig({ file, env = process.env, overrides = {}, cwd = process.cwd() } = {}) {
  const chosenFile = file || env[CONFIG_FILE_ENV];
  const filePath = path.resolve(cwd, chosenFile || DEFAULT_CONFIG_FILE);
  const values = readConfigFile(filePath, Boolean(chosenFile));
  const { config, warnings } = resolveConfig({
    values: values ?? {},
    env: withPostingKeyFile(env, cwd),
    overrides,
  });
  return { config, warnings, file: values === null ? null : filePath };
}

/**
 * Returns a copy of the configuration that is safe to print or log.
 *
 * @param {Config} config
 * @returns {Record<string, unknown>}
 */
function describeConfig(config) {
  return { ...config, postingKey: config.postingKey ? '<redacted>' : '<not set>' };
}

module.exports = {
  ConfigError,
  DEFAULT_RPC_NODES,
  FIELDS,
  describeConfig,
  envName,
  isValidAccountName,
  loadConfig,
  resolveConfig,
};
