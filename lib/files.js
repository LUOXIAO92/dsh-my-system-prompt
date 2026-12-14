/**
 * Project prompt files.
 *
 * Given a session working directory, locate the project root and turn the two
 * candidate lists (override, append) into rendered text. Everything below the
 * readers is pure, so the parsing rules can be exercised without a harness.
 */
import { closeSync, existsSync, fstatSync, openSync, readSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'

/** A line that opens or closes an optional frontmatter block. */
const FENCE_LINE = /^---[ \t]*$/

/** A frontmatter line: an ASCII key, a colon, then the value. */
const ENTRY_LINE = /^([A-Za-z][A-Za-z0-9_-]*)[ \t]*:[ \t]*(.*)$/

/** Frontmatter keys with a meaning here; anything else keeps the block literal. */
const SUPPORTED_KEYS = new Set(['interpolate'])

/** The only reference names this plugin will resolve. */
const REFERENCE_NAME = /^[a-z][a-z0-9_]*$/

/** Where the truncation notice is appended to an oversized file. */
const TRUNCATION_NOTICE = (limit) => `\n\n[project prompt truncated at ${limit} bytes]`

/** How far up the tree root discovery walks before giving up. */
const MAX_ANCESTORS = 256

/**
 * Read at most `limit` bytes from the head of a file.
 *
 * Reading a directory, a permission-denied path, or a vanished file is not an
 * error here: the caller wants "no usable text", never a failed request.
 * @param path - file to read.
 * @param limit - largest prefix to accept, in bytes.
 * @returns the decoded head plus whether text was dropped, or `undefined`.
 */
export function readBounded(path, limit) {
  let handle
  try {
    handle = openSync(path, 'r')
    const { size } = fstatSync(handle)
    const take = size > limit ? limit : size
    if (take === 0) return { text: '', truncated: false }
    const buffer = Buffer.allocUnsafe(take)
    const filled = readSync(handle, buffer, 0, take, 0)
    return { text: buffer.toString('utf8', 0, filled), truncated: size > limit }
  } catch {
    return undefined
  } finally {
    if (handle !== undefined) {
      try {
        closeSync(handle)
      } catch {
        // Nothing after the read depends on the descriptor.
      }
    }
  }
}

/**
 * Walk up from a working directory until one ancestor holds a marker.
 *
 * The ancestor chain is built first and scanned in order, so the check stays a
 * single pass and a missing marker anywhere simply falls back to the start.
 * @param cwd - directory the session is working in.
 * @param markers - relative entries whose presence marks the project root.
 * @returns the nearest ancestor holding a marker, else the resolved cwd.
 */
export function discoverRoot(cwd, markers) {
  const start = resolve(cwd)
  const chain = [start]
  for (let step = 0; step < MAX_ANCESTORS; step += 1) {
    const parent = dirname(chain[chain.length - 1])
    if (parent === chain[chain.length - 1]) break
    chain.push(parent)
  }
  const hit = chain.find((dir) => markers.some((marker) => existsSync(join(dir, marker))))
  return hit ?? start
}

/**
 * Accept the boolean spellings a prompt file may use.
 * @param raw - the value written after `interpolate:`.
 * @returns the boolean, or `undefined` when the spelling means nothing here.
 */
function readBoolean(raw) {
  switch (raw.toLowerCase()) {
    case 'true':
    case 'yes':
    case 'on':
    case '1':
      return true
    case 'false':
    case 'no':
    case 'off':
    case '0':
      return false
    default:
      return undefined
  }
}

/**
 * Separate an optional frontmatter block from the prompt text.
 *
 * A block only counts when it opens on line one, closes later, and every line
 * between is a supported `key: value`. Otherwise the whole file stays prompt
 * text, so a markdown horizontal rule at the top of a prompt is never eaten.
 * @param text - prompt file text after trimming.
 * @returns the body, the optional per-file setting, and a diagnostic note.
 */
export function splitFrontmatter(text) {
  const lines = text.split('\n')
  if (lines.length < 3 || !FENCE_LINE.test(lines[0])) return { body: text }
  const closing = lines.findIndex((line, index) => index > 0 && FENCE_LINE.test(line))
  if (closing < 0) return { body: text }

  const settings = new Map()
  for (let index = 1; index < closing; index += 1) {
    const line = lines[index].trim()
    if (line.length === 0) continue
    const entry = ENTRY_LINE.exec(line)
    if (entry === null) {
      return { body: text, note: `frontmatter line ${index + 1} is not "key: value"; keeping the block as text` }
    }
    if (!SUPPORTED_KEYS.has(entry[1])) {
      return { body: text, note: `unsupported frontmatter key "${entry[1]}"; keeping the block as text` }
    }
    settings.set(entry[1], entry[2].trim())
  }

  const body = lines.slice(closing + 1).join('\n').replace(/^\n/, '')
  const raw = settings.get('interpolate')
  if (raw === undefined) return { body }
  const value = readBoolean(raw)
  if (value === undefined) {
    return { body, note: `interpolate wants true or false, got "${raw}"; using the configured default` }
  }
  return { body, interpolate: value }
}

/**
 * Replace `{{name}}` references the assembly can actually answer.
 *
 * A reference survives untouched — braces and all — when the name is unknown,
 * malformed, or defined without a string value, so project text can contain
 * `{{` without failing an assembly. `\{{` yields a literal `{{`.
 * @param text - text carrying references.
 * @param values - the assembly's variable map.
 * @returns the expanded text plus every name left literal.
 */
export function expandReferences(text, values) {
  const unresolved = new Set()
  let output = ''
  let cursor = 0

  while (cursor < text.length) {
    const open = text.indexOf('{{', cursor)
    if (open < 0) {
      output += text.slice(cursor)
      break
    }
    if (open > 0 && text[open - 1] === '\\') {
      output += `${text.slice(cursor, open - 1)}{{`
      cursor = open + 2
      continue
    }
    const close = text.indexOf('}}', open + 2)
    const inner = close < 0 ? undefined : text.slice(open + 2, close)
    if (inner === undefined || inner.includes('{') || inner.includes('}')) {
      output += `${text.slice(cursor, open)}{{`
      cursor = open + 2
      continue
    }
    const value = REFERENCE_NAME.test(inner) ? values[inner] : undefined
    if (typeof value === 'string') {
      output += text.slice(cursor, open) + value
    } else {
      output += text.slice(cursor, close + 2)
      unresolved.add(inner)
    }
    cursor = close + 2
  }

  return { text: output, unresolved }
}

/**
 * Apply frontmatter and reference expansion to one prompt file.
 * @param source - prompt text after trimming.
 * @param values - the assembly's variable map.
 * @param options - normalized plugin options.
 * @param path - file being rendered, used in notes.
 * @returns the text to inject plus diagnostics.
 */
function render(source, values, options, path) {
  const parsed = splitFrontmatter(source)
  const notes = parsed.note === undefined ? [] : [`${path}: ${parsed.note}`]
  if (!(parsed.interpolate ?? options.interpolate)) return { text: parsed.body, notes }

  const expanded = expandReferences(parsed.body, values)
  if (expanded.unresolved.size > 0) {
    notes.push(`${path}: no value in this assembly for ${[...expanded.unresolved].sort().join(', ')}; left literal`)
  }
  return { text: expanded.text, notes }
}

/**
 * Take the first candidate under `root` whose text survives rendering.
 * @param root - the project root directory.
 * @param candidates - relative paths, in precedence order.
 * @param options - normalized plugin options.
 * @param values - the assembly's variable map.
 * @returns the path and rendered text, or `undefined` when nothing applies.
 */
function pick(root, candidates, options, values) {
  for (const relative of candidates) {
    const path = join(root, relative)
    if (!existsSync(path)) continue
    const head = readBounded(path, options.maxBytes)
    if (head === undefined) continue
    const text = head.text.trim()
    if (text.length === 0) continue
    const rendered = render(head.truncated ? `${text}${TRUNCATION_NOTICE(options.maxBytes)}` : text, values, options, path)
    const body = rendered.text.trim()
    if (body === '') continue
    return { path, text: rendered.text, notes: rendered.notes }
  }
  return undefined
}

/**
 * Resolve both prompt inputs for one working directory.
 * @param cwd - directory the session is working in.
 * @param options - normalized plugin options.
 * @param values - the assembly's variable map.
 * @returns the discovered root and whichever inputs exist.
 */
export function resolveSources(cwd, options, values) {
  const root = discoverRoot(cwd, options.rootMarkers)
  return {
    root,
    override: pick(root, options.overrideFiles, options, values),
    append: pick(root, options.appendFiles, options, values),
  }
}
