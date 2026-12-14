/**
 * Row configuration for dsh-my-system-prompt.
 *
 * The plugin exports no `Config` schema, so it owns validation itself: a bad
 * value fails activation with a message naming the field instead of being
 * silently ignored. Every field is optional.
 */

/** Section names used by default. */
const DEFAULT_OVERRIDE_SECTION = 'project:system'
const DEFAULT_APPEND_SECTION = 'project:system-append'

/**
 * Default placement orders.
 *
 * `overrideOrder` only decides the position of the single replacement section
 * it emits. `appendOrder` places the appended text after the harness's own
 * guidance sections (tool guidance ends at 3100, deliverable references at
 * 9000) and before the deployment persona suffix at 10200.
 */
const DEFAULT_OVERRIDE_ORDER = 0
const DEFAULT_APPEND_ORDER = 9500

/** Largest file the plugin reads, in bytes. */
const DEFAULT_MAX_BYTES = 1024 * 1024

/** @type {Readonly<Record<string, unknown>>} */
export const DEFAULTS = Object.freeze({
  overrideFiles: Object.freeze(['.dsh/SYSTEM.md', 'SYSTEM.md']),
  appendFiles: Object.freeze(['.dsh/SYSTEM.append.md', 'SYSTEM.append.md']),
  rootMarkers: Object.freeze(['.git']),
  maxBytes: DEFAULT_MAX_BYTES,
  interpolate: true,
  overrideSection: DEFAULT_OVERRIDE_SECTION,
  appendSection: DEFAULT_APPEND_SECTION,
  overrideOrder: DEFAULT_OVERRIDE_ORDER,
  appendOrder: DEFAULT_APPEND_ORDER,
})

/**
 * Report one invalid field.
 * @param field - configuration field name.
 * @param expectation - what the field accepts.
 * @returns never
 */
function invalid(field, expectation) {
  throw new Error(`dsh-my-system-prompt: ${field} ${expectation}`)
}

/**
 * Validate an optional list of relative paths or markers.
 * @param field - configuration field name.
 * @param value - the supplied value, if any.
 * @param fallback - defaults used when the field is absent.
 * @returns the accepted list.
 */
function listField(field, value, fallback) {
  if (value === undefined) return [...fallback]
  if (!Array.isArray(value) || value.length === 0) invalid(field, 'must be a non-empty array of strings')
  for (const entry of value) {
    if (typeof entry !== 'string' || entry.trim().length === 0) invalid(field, 'must contain only non-empty strings')
  }
  return value.map((entry) => entry.trim())
}

/**
 * Validate an optional finite number.
 * @param field - configuration field name.
 * @param value - the supplied value, if any.
 * @param fallback - default used when the field is absent.
 * @returns the accepted number.
 */
function numberField(field, value, fallback) {
  if (value === undefined) return fallback
  if (typeof value !== 'number' || !Number.isFinite(value)) invalid(field, 'must be a finite number')
  return value
}

/**
 * Validate an optional non-empty string.
 * @param field - configuration field name.
 * @param value - the supplied value, if any.
 * @param fallback - default used when the field is absent.
 * @returns the accepted string.
 */
function stringField(field, value, fallback) {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || value.trim().length === 0) invalid(field, 'must be a non-empty string')
  return value.trim()
}

/**
 * Validate an optional boolean.
 * @param field - configuration field name.
 * @param value - the supplied value, if any.
 * @param fallback - default used when the field is absent.
 * @returns the accepted boolean.
 */
function booleanField(field, value, fallback) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') invalid(field, 'must be a boolean')
  return value
}

/**
 * Normalize one row configuration.
 * @param config - the row's `config`, which may be absent.
 * @returns the complete options object carried by the listener.
 */
export function normalizeConfig(config) {
  const source = config !== null && typeof config === 'object' && !Array.isArray(config) ? config : {}
  const options = {
    overrideFiles: listField('overrideFiles', source.overrideFiles, DEFAULTS.overrideFiles),
    appendFiles: listField('appendFiles', source.appendFiles, DEFAULTS.appendFiles),
    rootMarkers: listField('rootMarkers', source.rootMarkers, DEFAULTS.rootMarkers),
    maxBytes: numberField('maxBytes', source.maxBytes, DEFAULTS.maxBytes),
    interpolate: booleanField('interpolate', source.interpolate, DEFAULTS.interpolate),
    overrideSection: stringField('overrideSection', source.overrideSection, DEFAULTS.overrideSection),
    appendSection: stringField('appendSection', source.appendSection, DEFAULTS.appendSection),
    overrideOrder: numberField('overrideOrder', source.overrideOrder, DEFAULTS.overrideOrder),
    appendOrder: numberField('appendOrder', source.appendOrder, DEFAULTS.appendOrder),
  }
  if (!Number.isInteger(options.maxBytes) || options.maxBytes <= 0) invalid('maxBytes', 'must be a positive integer')
  if (options.overrideSection === options.appendSection) invalid('appendSection', 'must differ from overrideSection')
  return options
}
