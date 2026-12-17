import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import {
  analyzeDiff,
  checkSkillIntegrity,
  extractHeadings,
  extractNewErrorMessages,
  formatMarkdownSummary,
  isAgentFacingSourceFile,
} from './check-agent-ux.mjs';

function withTempRepo(fn) {
  const dir = mkdtempSync(join(tmpdir(), 'flags-agent-ux-'));
  try {
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('extractHeadings', () => {
  it('extracts markdown headings and ignores fenced code blocks', () => {
    const md = [
      '# Top Title',
      '```bash',
      '# not a heading',
      '```',
      '## Set up the SDK',
      '### `FLAGS_SECRET`',
      '## Set up the SDK',
    ].join('\n');

    const headings = extractHeadings(md);
    assert.ok(headings.has('top-title'));
    assert.ok(headings.has('set-up-the-sdk'));
    assert.ok(headings.has('set-up-the-sdk-1'));
    assert.ok(headings.has('flags_secret'));
    assert.ok(!headings.has('not-a-heading'));
  });
});

describe('checkSkillIntegrity', () => {
  it('catches broken relative links, anchors, unknown imports, and anti-patterns', () => {
    withTempRepo((root) => {
      mkdirSync(join(root, 'packages/flags'), { recursive: true });
      writeFileSync(
        join(root, 'packages/flags/package.json'),
        JSON.stringify({
          name: 'flags',
          exports: { '.': './dist/index.js', './next': './dist/next.js' },
        }),
      );

      mkdirSync(join(root, 'skills/demo/references'), { recursive: true });
      writeFileSync(
        join(root, 'skills/demo/references/guide.md'),
        '# Guide\n\n## Valid Section\n',
      );
      writeFileSync(
        join(root, 'skills/demo/SKILL.md'),
        [
          '---',
          'name: demo',
          'description: Demo skill',
          '---',
          '',
          'See [missing](references/missing.md) and [bad anchor](references/guide.md#nope).',
          'See [good](references/guide.md#valid-section).',
          '',
          '```ts',
          "import { flag } from 'flags/bogus';",
          "import { flag as ok } from 'flags/next';",
          'client.initialize();',
          '```',
          '',
          '```bash',
          'cat .env.local',
          'pnpm add @vercel/flags',
          'vercel flags archive my-flag --confirm-name my-flag',
          '```',
        ].join('\n'),
      );

      const findings = checkSkillIntegrity(root);
      const rules = findings.map((f) => f.rule);
      assert.ok(rules.includes('skill-broken-link'));
      assert.ok(rules.includes('skill-broken-anchor'));
      assert.ok(rules.includes('skill-unknown-import'));
      assert.ok(rules.includes('skill-module-scope-initialize'));
      assert.ok(rules.includes('skill-env-local-read'));
      assert.ok(rules.includes('skill-deprecated-package'));
      assert.ok(rules.includes('skill-destructive-auto-confirm'));
    });
  });

  it('allows explicit warnings against anti-patterns', () => {
    withTempRepo((root) => {
      mkdirSync(join(root, 'packages/flags'), { recursive: true });
      writeFileSync(
        join(root, 'packages/flags/package.json'),
        JSON.stringify({
          name: 'flags',
          exports: { './next': './dist/next.js' },
        }),
      );
      mkdirSync(join(root, 'skills/demo'), { recursive: true });
      writeFileSync(
        join(root, 'skills/demo/SKILL.md'),
        [
          '---',
          'name: demo',
          'description: Demo skill',
          '---',
          '',
          'Do not add a module-scope `client.initialize()` call.',
          'Never read `.env.local` with `cat .env.local`.',
          'Never pass `--confirm-name` to `vercel flags archive my-flag --confirm-name my-flag` without approval.',
        ].join('\n'),
      );

      const findings = checkSkillIntegrity(root);
      assert.deepEqual(findings, []);
    });
  });
});

describe('analyzeDiff', () => {
  it('flags public entrypoint export and env-var changes without skill updates', () => {
    const diffByFile = new Map([
      [
        'packages/adapter-vercel/src/index.ts',
        '+export function createSpecialAdapter() {}',
      ],
      [
        'packages/vercel-flags-core/src/controller/auth.ts',
        '+const mode = process.env.VERCEL_FLAGS_NEW_MODE;',
      ],
    ]);

    const result = analyzeDiff({
      changedFiles: [...diffByFile.keys()],
      diffByFile,
      newErrorMessages: extractNewErrorMessages(
        'packages/adapter-vercel/src/index.ts',
        "+throw new Error('bad input');",
      ),
    });

    const rules = result.findings.map((f) => f.rule);
    assert.ok(rules.includes('skill-parity'));
    assert.ok(rules.includes('error-actionability'));
    assert.equal(result.recommendMysteryShopper, true);
  });

  it('stays quiet for internal helper changes and test-only files', () => {
    assert.equal(
      isAgentFacingSourceFile('packages/flags/src/next/overrides.test.ts'),
      false,
    );
    assert.equal(
      isAgentFacingSourceFile('packages/flags/src/next/binding.ts'),
      true,
    );

    const diffByFile = new Map([
      [
        'packages/flags/src/next/binding.ts',
        '+export async function beforeSyncIO() {}',
      ],
    ]);

    const result = analyzeDiff({
      changedFiles: ['packages/flags/src/next/binding.ts'],
      diffByFile,
    });

    assert.deepEqual(result.findings, []);
    assert.equal(result.recommendMysteryShopper, false);
  });

  it('clears skill-parity warning when skills/ is updated in the same PR', () => {
    const diffByFile = new Map([
      [
        'packages/adapter-vercel/src/index.ts',
        '+export function createSpecialAdapter() {}',
      ],
    ]);

    const result = analyzeDiff({
      changedFiles: [
        'packages/adapter-vercel/src/index.ts',
        'skills/flags-sdk/SKILL.md',
      ],
      diffByFile,
    });

    assert.deepEqual(result.findings, []);
    assert.equal(result.recommendMysteryShopper, true);

    const summary = formatMarkdownSummary(result);
    assert.match(summary, /Live agent check recommended/);
  });
});
