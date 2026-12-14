import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'

import { apply } from '../index.js'
import { discoverRoot, expandReferences, splitFrontmatter } from '../lib/files.js'

const PERSONA = { name: 'deployment:persona-prefix', order: 0, text: 'You are a coding agent.' }
const BASH = { name: 'tool:bash', order: 1000, text: 'Run commands with bash.' }

/**
 * Build an assembly shaped like the harness's.
 * @param sections - the sections to carry.
 * @param variables - the variable map to expose.
 */
function assembly(sections = [PERSONA, BASH], variables = { model: 'deepseek-flash', cwd: '/tmp' }) {
  return { sections: sections.map((section) => ({ ...section })), contexts: [], variables: { ...variables } }
}

/**
 * Mount the plugin on a recording context.
 * @param config - optional row configuration.
 */
function harness(config) {
  const listeners = new Map()
  const logs = { info: [], warn: [] }
  const ctx = {
    on(event, listener) {
      listeners.set(event, listener)
      return () => listeners.delete(event)
    },
    logger: {
      info: (...args) => logs.info.push(args),
      warn: (...args) => logs.warn.push(args),
    },
  }
  apply(ctx, config)
  const listener = listeners.get('system-prompt/assemble')
  assert.equal(typeof listener, 'function', 'the plugin registers the assembly waterfall')
  return {
    logs,
    run(nextAssembly = assembly(), context = {}) {
      return listener(nextAssembly, context, async () => nextAssembly)
    },
  }
}

/**
 * Create a throwaway project with a `.git` marker.
 */
function project() {
  const dir = mkdtempSync(join(tmpdir(), 'psp-'))
  mkdirSync(join(dir, '.git'), { recursive: true })
  return {
    dir,
    write(relative, text) {
      const target = join(dir, relative)
      mkdirSync(dirname(target), { recursive: true })
      writeFileSync(target, text)
    },
    cleanup() {
      rmSync(dir, { recursive: true, force: true })
    },
  }
}

test('passes the assembly through when no project file applies', async () => {
  const repo = project()
  try {
    const original = assembly()
    const result = await harness().run(original, { session: { header: { cwd: repo.dir } } })
    assert.equal(result, original)
  } finally {
    repo.cleanup()
  }
})

test('appends one ordered section from SYSTEM.append.md', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', 'Always answer in Chinese.')
    const original = assembly()
    const result = await harness().run(original, { session: { header: { cwd: repo.dir } } })

    assert.equal(result.sections.length, 3)
    assert.deepEqual(result.sections.slice(0, 2), original.sections, 'existing sections are preserved')
    const appended = result.sections[2]
    assert.equal(appended.name, 'project:system-append')
    assert.equal(appended.text, 'Always answer in Chinese.')
    assert.equal(appended.interpolate, false)
    assert.ok(Number.isFinite(appended.order), 'every section carries a finite order')
    assert.deepEqual(result.contexts, original.contexts)
  } finally {
    repo.cleanup()
  }
})

test('replaces every section from SYSTEM.md', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.md', 'You are the project bot.')
    const result = await harness().run(assembly(), { session: { header: { cwd: repo.dir } } })

    assert.equal(result.sections.length, 1)
    assert.deepEqual(result.sections[0], {
      name: 'project:system',
      order: 0,
      text: 'You are the project bot.',
      interpolate: false,
    })
    assert.ok(Number.isFinite(result.sections[0].order))
  } finally {
    repo.cleanup()
  }
})

test('folds the append file into an override in file order', async () => {
  const repo = project()
  try {
    repo.write('SYSTEM.md', 'Override text.')
    repo.write('SYSTEM.append.md', 'Appended text.')
    const result = await harness().run(assembly(), { session: { header: { cwd: repo.dir } } })

    assert.equal(result.sections.length, 1)
    assert.equal(result.sections[0].name, 'project:system')
    assert.equal(result.sections[0].text, 'Override text.\n\nAppended text.')
  } finally {
    repo.cleanup()
  }
})

test('prefers the .dsh candidate over the project root copy', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', 'from .dsh')
    repo.write('SYSTEM.append.md', 'from root')
    const result = await harness().run(assembly(), { session: { header: { cwd: repo.dir } } })

    assert.equal(result.sections.at(-1).text, 'from .dsh')
  } finally {
    repo.cleanup()
  }
})

test('substitutes known variables and leaves unknown references literal', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', 'Model {{model}}; unknown {{nope}}; spaced {{ spaced }}; dotted {{a.b}}')
    const result = await harness().run(assembly(), { session: { header: { cwd: repo.dir } } })

    assert.equal(
      result.sections.at(-1).text,
      'Model deepseek-flash; unknown {{nope}}; spaced {{ spaced }}; dotted {{a.b}}',
    )
  } finally {
    repo.cleanup()
  }
})

test('strips a recognized frontmatter block and honours interpolate: false', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', '---\ninterpolate: false\n---\nKeep {{model}} literal.')
    const result = await harness().run(assembly(), { session: { header: { cwd: repo.dir } } })

    assert.equal(result.sections.at(-1).text, 'Keep {{model}} literal.')
  } finally {
    repo.cleanup()
  }
})

test('keeps an unrecognized frontmatter block as prompt text', async () => {
  const repo = project()
  try {
    const source = '---\ntitle: Notes\n---\nBody.'
    repo.write('.dsh/SYSTEM.append.md', source)
    const result = await harness().run(assembly(), { session: { header: { cwd: repo.dir } } })

    assert.equal(result.sections.at(-1).text, source)
  } finally {
    repo.cleanup()
  }
})

test('renders an escaped reference as literal braces', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', 'Literal \\{{model}} braces.')
    const result = await harness().run(assembly(), { session: { header: { cwd: repo.dir } } })

    assert.equal(result.sections.at(-1).text, 'Literal {{model}} braces.')
  } finally {
    repo.cleanup()
  }
})

test('finds the project root above the working directory', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', 'Root instruction.')
    const nested = join(repo.dir, 'packages', 'app')
    mkdirSync(nested, { recursive: true })
    const result = await harness().run(assembly(), { session: { header: { cwd: nested } } })

    assert.equal(result.sections.at(-1).text, 'Root instruction.')
    assert.equal(discoverRoot(nested, ['.git']), repo.dir)
  } finally {
    repo.cleanup()
  }
})

test('passes through when the working directory is unknown', async () => {
  const original = assembly()
  const result = await harness().run(original, {})
  assert.equal(result, original)
})

test('passes through when a candidate cannot be read', async () => {
  const repo = project()
  try {
    mkdirSync(join(repo.dir, '.dsh', 'SYSTEM.append.md'), { recursive: true })
    const original = assembly()
    const result = await harness().run(original, { session: { header: { cwd: repo.dir } } })
    assert.equal(result, original)
  } finally {
    repo.cleanup()
  }
})

test('truncates text above maxBytes and keeps the assembly valid', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', 'abcdefghijklmnop')
    const result = await harness({ maxBytes: 8 }).run(assembly(), { session: { header: { cwd: repo.dir } } })

    assert.equal(result.sections.at(-1).text, 'abcdefgh\n\n[project prompt truncated at 8 bytes]')
  } finally {
    repo.cleanup()
  }
})

test('honours configured section names and orders', async () => {
  const appendRepo = project()
  const overrideRepo = project()
  try {
    appendRepo.write('.dsh/SYSTEM.append.md', 'Appended.')
    overrideRepo.write('SYSTEM.md', 'Override.')
    const appendResult = await harness({ appendSection: 'p:a', appendOrder: 7 }).run(assembly(), {
      session: { header: { cwd: appendRepo.dir } },
    })
    const overrideResult = await harness({ overrideSection: 'p:o', overrideOrder: 5 }).run(assembly(), {
      session: { header: { cwd: overrideRepo.dir } },
    })

    assert.equal(appendResult.sections.at(-1).name, 'p:a')
    assert.equal(appendResult.sections.at(-1).order, 7)
    assert.equal(overrideResult.sections.length, 1)
    assert.equal(overrideResult.sections[0].name, 'p:o')
    assert.equal(overrideResult.sections[0].order, 5)
  } finally {
    appendRepo.cleanup()
    overrideRepo.cleanup()
  }
})

test('warns once when a complete prompt section suppresses the override', async () => {
  const repo = project()
  try {
    repo.write('SYSTEM.md', 'Override.')
    const plugged = harness()
    const complete = assembly([{ name: 'persona', order: 0, text: 'preset', complete: true }])
    const context = { session: { id: 's1', header: { cwd: repo.dir } } }

    const first = await plugged.run(complete, context)
    await plugged.run(complete, context)

    assert.equal(first.sections[0].text, 'Override.', 'the listener still returns its replacement')
    assert.equal(plugged.logs.warn.length, 1, 'the warning is emitted once per session')
  } finally {
    repo.cleanup()
  }
})

test('deduplicates a section it appended on an earlier assembly', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', 'Fresh text.')
    const stale = assembly([PERSONA, { name: 'project:system-append', order: 9500, text: 'Stale text.' }])
    const result = await harness().run(stale, { session: { header: { cwd: repo.dir } } })

    const matches = result.sections.filter((section) => section.name === 'project:system-append')
    assert.equal(matches.length, 1)
    assert.equal(matches[0].text, 'Fresh text.')
  } finally {
    repo.cleanup()
  }
})

test('rethrows a downstream listener failure instead of hiding it', async () => {
  const plugged = harness()
  const failure = new Error('downstream failed')
  const listeners = []
  const ctx = {
    on: (event, listener) => listeners.push([event, listener]),
    logger: { info() {}, warn() {} },
  }
  apply(ctx)
  const listener = listeners.find(([event]) => event === 'system-prompt/assemble')[1]

  await assert.rejects(listener(assembly(), {}, async () => {
    throw failure
  }), failure)
  assert.equal(plugged.logs.warn.length, 0)
})

test('ignores blank files', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', '   \n\n\t\n')
    const original = assembly()
    const result = await harness().run(original, { session: { header: { cwd: repo.dir } } })
    assert.equal(result, original)
  } finally {
    repo.cleanup()
  }
})

test('logs one resolution per distinct project', async () => {
  const repo = project()
  try {
    repo.write('.dsh/SYSTEM.append.md', 'Text.')
    const plugged = harness()
    const context = { session: { header: { cwd: repo.dir } } }
    await plugged.run(assembly(), context)
    await plugged.run(assembly(), context)

    assert.equal(plugged.logs.info.length, 1)
    assert.match(String(plugged.logs.info[0][1]), /SYSTEM\.append\.md/)
  } finally {
    repo.cleanup()
  }
})

test('validates configuration at activation', () => {
  assert.throws(() => harness({ maxBytes: 0 }), /maxBytes/)
  assert.throws(() => harness({ maxBytes: 1.5 }), /maxBytes/)
  assert.throws(() => harness({ overrideFiles: [] }), /overrideFiles/)
  assert.throws(() => harness({ overrideFiles: 'SYSTEM.md' }), /overrideFiles/)
  assert.throws(() => harness({ appendOrder: Number.NaN }), /appendOrder/)
  assert.throws(() => harness({ appendSection: 'project:system', overrideSection: 'project:system' }), /appendSection/)
  assert.throws(() => harness({ interpolate: 'yes' }), /interpolate/)
})

test('parses frontmatter and variables without a filesystem', () => {
  assert.deepEqual(splitFrontmatter('plain'), { body: 'plain' })
  assert.deepEqual(splitFrontmatter('---\ninterpolate: no\n---\nbody'), { body: 'body', interpolate: false })
  assert.equal(splitFrontmatter('---\nunknown: 1\n---\nbody').note.includes('unsupported frontmatter key'), true)
  assert.equal(splitFrontmatter('---\ninterpolate: maybe\n---\nbody').note.includes('wants true or false'), true)
  assert.deepEqual(expandReferences('a {{x}} \\{{y}}', { x: 'X' }), { text: 'a X {{y}}', unresolved: new Set() })
})
