import { describe, expect, it } from 'vitest';
import { hasUseFlagsDirective, readDirective } from './directive';

describe('hasUseFlagsDirective', () => {
  it.each([
    "'use flags';\nexport const a = 1;",
    '"use flags"\nexport const a = 1;',
    "// The flags of the shop\n'use flags';",
    "/* comment */ 'use strict'; 'use flags';",
    "#!/usr/bin/env node\n'use flags';",
  ])('finds the directive in %j', (source) => {
    expect(hasUseFlagsDirective(source)).toBe(true);
  });

  it.each([
    "import x from 'y';\n'use flags';",
    "const a = 'use flags';",
    "'use client';",
    '',
    "'use flagsx';",
  ])('does not find the directive in %j', (source) => {
    expect(hasUseFlagsDirective(source)).toBe(false);
  });
});

describe('readDirective', () => {
  it.each([
    ["'use flags';", 'found'],
    ["import x from 'y';", 'absent'],
    ['/* a license which goes on', 'incomplete'],
    ["// comment\n'use fl", 'incomplete'],
    ['// only a comment', 'incomplete'],
  ])('reads %j as %s', (source, result) => {
    expect(readDirective(source)).toBe(result);
  });
});
