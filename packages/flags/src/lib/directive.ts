/**
 * What the directive prologue of a source shows about `'use flags'`:
 *
 * - `found`: the prologue has the directive.
 * - `absent`: the prologue ends without the directive.
 * - `incomplete`: the source ends inside the prologue, e.g. in a comment.
 *   Only for a part of a module, e.g. its first bytes: the rest of the
 *   module can still have the directive.
 */
export type DirectiveResult = 'found' | 'absent' | 'incomplete';

/**
 * Reads the directive prologue of a source: comments, whitespace and string
 * literals at the start of the module, as for `'use client'`. It is not a
 * parser.
 *
 * @internal
 */
export function readDirective(source: string): DirectiveResult {
  let rest = source.replace(/^#![^\n]*/, '');
  for (;;) {
    rest = rest.replace(/^(?:\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/)+/, '');
    const directive = /^(['"])([^'"\n]*)\1\s*;?/.exec(rest);
    if (directive) {
      if (directive[2] === 'use flags') {
        return 'found';
      }
      rest = rest.slice(directive[0].length);
      continue;
    }
    // The source ends in the prologue: nothing more, a comment without its
    // end, or a string without its end quote
    if (rest === '' || rest.startsWith('/*') || /^(['"])[^'"\n]*$/.test(rest)) {
      return 'incomplete';
    }
    return 'absent';
  }
}

/**
 * Whether a module starts with the `'use flags'` directive. It reads only the
 * directive prologue: comments, whitespace and string literals at the start
 * of the module, as for `'use client'`. It is not a parser.
 */
export function hasUseFlagsDirective(source: string): boolean {
  return readDirective(source) === 'found';
}
