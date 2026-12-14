# dsh-my-system-prompt

English | [中文](README.md)

A **project-level system prompt** plugin for DeepSeek Harness (dsh): it reads
`SYSTEM.md` / `SYSTEM.append.md` from the root of the session's project and
replaces or extends that session's system prompt.

One plugin, two modes:

| File (project root or `.dsh/`) | Behaviour |
|---|---|
| `.dsh/SYSTEM.md`, then `SYSTEM.md` | **Replace**: the whole system prompt becomes this file (the preset's persona and tool guidance are no longer sent; the tool catalog itself is unaffected) |
| `.dsh/SYSTEM.append.md`, then `SYSTEM.append.md` | **Append**: keep the existing prompt and add one section at the end |

When both files exist, replace wins and the appended text follows the replaced
text, separated by a blank line. When neither exists, the assembled prompt passes
through untouched and the preset keeps owning it.

## Installation

### Local directory (development / personal use)

On the **Plugins** page, use "Add plugin" and pick this directory, or:

```sh
pnpm add file:/absolute/path/to/dsh-my-system-prompt
```

Then add it to the profile's `dsh.profile.bundles`. Running `install_bundle`
from `plugin_manager` with `target` set to this directory does both steps.

### npm

```sh
pnpm add dsh-my-system-prompt
```

Requires `engines.dsh: ^0.3.0-rc.1`. On dsh 0.2.x use
`@someok/dsh-project-system-prompt` instead.

## Usage

Drop one file at the project root — the nearest ancestor of the session's working
directory that contains `.git`, or the working directory itself when no ancestor
does:

```markdown
<!-- .dsh/SYSTEM.append.md -->
This repository is a monorepo:
- Packages live under packages/*, each with its own test command.
- After editing, run `pnpm -r --filter <package> test`.

The current model is {{model}} and the working directory is {{cwd}}.
```

The file is re-read on **every model step**: an edit applies on the next step, and
deleting it restores the preset's prompt on the next step, with no restart and no
new session.

### Variables

Variables the harness registered — `{{model}}`, `{{cwd}}`, `{{provider}}` and any
others — are substituted. The rules are **lenient**: unknown names, `{{ spaced }}`,
and `{{a.b}}` all stay literal, and can never fail a request. `\{{` renders a
literal `{{`. Substituted values are not scanned again.

### Frontmatter

A file can turn interpolation off with frontmatter (useful for templates or docs):

```markdown
---
interpolate: false
---
`{{model}}` written here stays literal.
```

The block is only recognised when the first line is `---`, a closing `---` exists,
and every line between is a `key: value` this plugin knows — then it is removed
from the prompt. Anything else (a Markdown horizontal rule, another tool's
frontmatter) stays in the prompt as text instead of being eaten. The only
supported key is `interpolate` (`true/false/yes/no/on/off/1/0`).

## Configuration

All fields are optional and go in the row's `config`:

```yaml
- id: my-system-prompt
  config:
    overrideFiles: ['.dsh/SYSTEM.md', 'SYSTEM.md']
    appendFiles: ['.dsh/SYSTEM.append.md', 'SYSTEM.append.md']
    rootMarkers: ['.git']
    maxBytes: 1048576
    interpolate: true
    overrideSection: 'project:system'
    appendSection: 'project:system-append'
    overrideOrder: 0
    appendOrder: 9500
```

| Field | Default | Meaning |
|---|---|---|
| `overrideFiles` | `['.dsh/SYSTEM.md', 'SYSTEM.md']` | Replace-mode candidates, first usable one wins |
| `appendFiles` | `['.dsh/SYSTEM.append.md', 'SYSTEM.append.md']` | Append-mode candidates |
| `rootMarkers` | `['.git']` | Entries that mark the project root, e.g. `['.git', '.hg']` |
| `maxBytes` | `1048576` | Per-file read cap; the excess is truncated and annotated |
| `interpolate` | `true` | Default when a file writes no frontmatter |
| `overrideSection` | `project:system` | Section name for the replacement |
| `appendSection` | `project:system-append` | Section name for the appended text |
| `overrideOrder` | `0` | Order of the replacement section (same slot as the persona prefix) |
| `appendOrder` | `9500` | Order of the appended section: after tool guidance, before the persona suffix (10200) |

An invalid value **fails activation and names the field**; it is never silently
ignored.

## Known limitations

- **A preset's `complete` persona suppresses replace mode.** The harness applies
  `complete: true` sections after the assembly waterfall (`chat` and `minimal`
  presets use one), so a `SYSTEM.md` replacement has no effect under those
  presets. The plugin logs one warning for that session; append mode is
  unaffected.
- **Scoped to a project only**: no per-session or per-subdirectory override.
- Replace mode drops the preset's tool-usage guidance (the tools themselves stay),
  which can make the model use them less carefully. Append mode covers most needs.
- Root discovery only looks at `rootMarkers`; nested layouts from other VCS tools
  are not supported. Symlinks are followed to their resolved real path.
- Every model step reads the files (they are small, nothing is cached); instant
  edits are the reason for that I/O.

## Acknowledgements

Design inspired by
[`@someok/dsh-project-system-prompt`](https://www.npmjs.com/package/@someok/dsh-project-system-prompt).

## Development

```sh
node --test        # 21 cases, plain Node, no dependencies
```

Layout:

```
index.js          # entry point (name / apply)
lib/config.js     # config validation and defaults
lib/files.js      # root discovery, bounded reads, frontmatter, expansion
lib/hook.js       # the system-prompt/assemble listener
cordis.patch.yml  # bundle row declaration
```

## License

MIT
