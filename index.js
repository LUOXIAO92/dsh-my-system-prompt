/**
 * Project-level system prompt for DeepSeek Harness.
 *
 * The harness assembles a system prompt for every model step. This plugin hooks
 * that assembly and injects text from the session's project root — the nearest
 * ancestor of the working directory holding one of `rootMarkers` (`.git` by
 * default), or the working directory itself when no ancestor does:
 *
 * 1. Override — `.dsh/SYSTEM.md`, then `SYSTEM.md`. When one holds non-blank
 *    text, the assembled sections collapse to that text: the preset's persona
 *    and its tool guidance drop out of the prompt for that request. The tool
 *    catalog itself is untouched, because it travels outside the prompt.
 * 2. Append — `.dsh/SYSTEM.append.md`, then `SYSTEM.append.md`. When one holds
 *    non-blank text, it becomes one extra section next to the preset's own.
 * 3. Neither applies: the assembly passes through by identity.
 *
 * Files are read once per model step, never cached, so an edit lands on the next
 * step of every session in that project and deleting the file restores the
 * preset's prompt the same way. Project text never goes through the harness's
 * strict interpolation: unknown `{{names}}` stay literal and a read error falls
 * back to the untouched assembly instead of failing the request.
 */
import { installPromptHook } from './lib/hook.js'

/** Name this plugin registers with cordis. */
export const name = 'dsh-my-system-prompt'

/**
 * Mount the project-prompt waterfall listener.
 * @param ctx - context the row is applied on.
 * @param config - optional row configuration; see README.
 */
export function apply(ctx, config) {
  installPromptHook(ctx, config)
}
