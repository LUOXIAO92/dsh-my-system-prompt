/**
 * The `system-prompt/assemble` waterfall listener.
 *
 * A plugin must never turn a working request into a failed one, so the rewrite
 * below is total: unreadable files, unknown context shapes, and blank prompts
 * all leave the assembly exactly as the harness produced it. Only a failure of
 * a downstream listener is rethrown, because that one is not ours to swallow.
 */
import { normalizeConfig } from './config.js'
import { resolveSources } from './files.js'

/** The waterfall this plugin contributes to. */
const ASSEMBLY_EVENT = 'system-prompt/assemble'

/**
 * Read the session working directory out of an assembly context.
 *
 * `@deepseek-ai/dsh-agent` puts it on `session`; some call sites hang the agent
 * off the context instead; diagnostics carry neither.
 * @param context - the waterfall's assembly context.
 * @returns the working directory, or `undefined` when it is not knowable.
 */
function workingDirectory(context) {
  for (const candidate of [context?.session, context?.agent?.session]) {
    const cwd = candidate?.header?.cwd
    if (typeof cwd === 'string' && cwd.length > 0) return cwd
  }
  return undefined
}

/**
 * Whether a downstream contribution claims the whole prompt.
 *
 * The harness applies such a section after this waterfall, so an override built
 * here would be replaced later. Appending still works; only the list changes.
 * @param assembly - the assembly returned by downstream listeners.
 * @returns whether a `complete` section is present.
 */
function ownsPrompt(assembly) {
  return Array.isArray(assembly?.sections) && assembly.sections.some((section) => section?.complete === true)
}

/**
 * Build the replacement section for override mode.
 * @param text - the rendered override (and append) text.
 * @param options - normalized plugin options.
 */
function replacementSection(text, options) {
  return { name: options.overrideSection, order: options.overrideOrder, text, interpolate: false }
}

/**
 * Build the extra section for append mode.
 * @param text - the rendered append text.
 * @param options - normalized plugin options.
 */
function appendedSection(text, options) {
  return { name: options.appendSection, order: options.appendOrder, text, interpolate: false }
}

/**
 * Install the waterfall listener on one plugin context.
 * @param ctx - context the row is applied on.
 * @param config - optional row configuration; see README.
 */
export function installPromptHook(ctx, config) {
  const options = normalizeConfig(config)
  /** The last resolution written to the log, so a stable project logs once. */
  let loggedResolution = ''
  /** Sessions already told about a complete section, so each is warned once. */
  const warnedSessions = new Set()

  /**
   * Rewrite one assembly from project files.
   * @param assembly - the downstream assembly.
   * @param context - the waterfall's assembly context.
   * @returns the rewritten assembly, or the same object when nothing applies.
   */
  function rewrite(assembly, context) {
    const cwd = workingDirectory(context)
    if (cwd === undefined) return assembly
    const { override, append } = resolveSources(cwd, options, assembly?.variables ?? {})
    if (override === undefined && append === undefined) return assembly

    const resolution = [override?.path ?? '-', append?.path ?? '-', [...(override?.notes ?? []), ...(append?.notes ?? [])].join(' ; ')].join(' | ')
    if (resolution !== loggedResolution) {
      loggedResolution = resolution
      ctx.logger?.info?.('dsh-my-system-prompt: %s', resolution)
    }

    if (override !== undefined) {
      if (ownsPrompt(assembly)) {
        const session = context?.session?.id ?? context?.agent?.session?.id ?? 'unknown'
        if (!warnedSessions.has(session)) {
          warnedSessions.add(session)
          ctx.logger?.warn?.(
            'dsh-my-system-prompt: %s cannot take effect here because this agent preset owns the whole prompt; use %s to extend it instead',
            override.path,
            options.appendFiles[0],
          )
        }
      }
      const text = [override.text, append?.text].filter((part) => part !== undefined).join('\n\n')
      return { ...assembly, sections: [replacementSection(text, options)] }
    }

    const sections = (Array.isArray(assembly?.sections) ? assembly.sections : []).filter(
      (section) => section?.name !== options.appendSection,
    )
    return { ...assembly, sections: [...sections, appendedSection(append.text, options)] }
  }

  ctx.on(ASSEMBLY_EVENT, async (assembly, context, next) => {
    const assembled = await next()
    try {
      return rewrite(assembled, context)
    } catch (error) {
      ctx.logger?.warn?.('dsh-my-system-prompt: assembly left untouched: %o', error)
      return assembled
    }
  })
}
