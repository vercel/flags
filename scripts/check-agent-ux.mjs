import { execFileSync } from 'node:child_process';
import {
  appendFileSync,
  existsSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { dirname, posix, relative, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');

const SKILL_LIMITS = {
  bodyLines: 500,
};

const SKILL_FILES_ROOT = 'skills';

// Packages whose public API / behavior changes should be checked against skills.
const AGENT_FACING_PACKAGE_PREFIXES = [
  'packages/flags/',
  'packages/adapter-vercel/',
  'packages/vercel-flags-core/',
  'packages/prepare-flags-definitions/',
  'packages/framework-',
];

const NON_BEHAVIORAL_FILE_RE =
  /(?:^|\/)(?:CHANGELOG\.md|README\.md|.*\.test\.[cm]?[jt]sx?|.*\.spec\.[cm]?[jt]sx?|__tests__\/.*)$/;

// Public entrypoint files whose export changes actually alter the published SDK API.
const PUBLIC_ENTRYPOINT_RE =
  /^packages\/[^/]+\/(?:package\.json|src\/(?:index(?:\.[^/]+)?|next\/index|sveltekit\/index|react\/index|analytics|openfeature(?:\.[^/]+)?)\.[cm]?[jt]sx?)$/;

const PUBLIC_EXPORT_DIFF_PATTERNS = [
  /^[+-]\s*export\s+(?:async\s+)?(?:function|const|class|type|interface|enum)\s+([A-Za-z_$][\w$]*)/,
  /^[+-]\s*export\s+\{[^}]+\}/,
  /^[+-]\s*"(\.\/[^"]+)"\s*:/,
];

const ENV_VAR_DIFF_PATTERN = /^[+-].*\b(process\.env\.[A-Z][A-Z0-9_]+)\b/;

// Known agent-operability footguns in skill instructions.
const SKILL_ANTI_PATTERNS = [
  {
    id: 'skill-env-local-read',
    pattern:
      /\b(?:cat|head|tail|less|grep|readFileSync)\s+[^\n]*\.env\.local\b/i,
    allowIfLineMatches: /do not|never|avoid|without reading/i,
    message:
      'Skill instructs reading `.env.local` directly; skills must never read `.env.local` contents into agent context.',
  },
  {
    id: 'skill-deprecated-package',
    pattern:
      /\b(?:pnpm\s+(?:add|i|install)|npm\s+(?:i|install)|yarn\s+add|bun\s+add)\s+[^\n]*@vercel\/flags\b(?!-core)/,
    allowIfLineMatches: /do not|never|avoid|deprecated|renamed from/i,
    message:
      'Skill installs deprecated `@vercel/flags` instead of `flags` (or `@vercel/flags-core`).',
  },
  {
    id: 'skill-module-scope-initialize',
    pattern: /\bclient\.initialize\s*\(\s*\)/,
    allowIfLineMatches: /do not|never|avoid|must wait|optional/i,
    message:
      'Skill mentions `client.initialize()` without warning against module-scope initialization (OIDC request-context timing bug).',
  },
];

// Phrases that signal a skill tells agents to skip verification or auto-approve destructive actions.
const DESTRUCTIVE_CLI_LINE_RE =
  /\bvercel\s+flags\s+(?:archive|delete|rm|unarchive|segments\s+delete|entities\s+delete|sdk-keys\s+revoke|connections\s+remove)\b[^\n]*(?:--yes|-y|--confirm-name)\b/;

function parseArgs(argv) {
  const args = {
    base: null,
    head: 'HEAD',
    json: false,
    reportFile: null,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i];
    if (token === '--base' && argv[i + 1]) {
      args.base = argv[i + 1];
      i += 1;
    } else if (token === '--head' && argv[i + 1]) {
      args.head = argv[i + 1];
      i += 1;
    } else if (token === '--json') {
      args.json = true;
    } else if (token === '--report-file' && argv[i + 1]) {
      args.reportFile = argv[i + 1];
      i += 1;
    }
  }
  return args;
}

function runGit(root, gitArgs) {
  return execFileSync('git', gitArgs, {
    cwd: root,
    encoding: 'utf8',
    maxBuffer: 16 * 1024 * 1024,
  });
}

function walkMarkdownFiles(dir, results = []) {
  if (!existsSync(dir)) {
    return results;
  }
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = resolve(dir, entry.name);
    if (entry.isDirectory()) {
      walkMarkdownFiles(full, results);
    } else if (entry.isFile() && entry.name.endsWith('.md')) {
      results.push(full);
    }
  }
  return results;
}

function slugifyHeading(text) {
  return text
    .toLowerCase()
    .replace(/`([^`]*)`/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[^\p{L}\p{N}\s_-]/gu, '')
    .trim()
    .replace(/\s+/g, '-');
}

export function extractHeadings(markdown) {
  const headings = new Set();
  const counts = new Map();
  let inFence = false;
  for (const rawLine of markdown.split('\n')) {
    const line = rawLine.trimEnd();
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const match = /^#{1,6}\s+(.+?)\s*#*$/.exec(line);
    if (!match) {
      continue;
    }
    const base = slugifyHeading(match[1]);
    if (!base) {
      continue;
    }
    const count = counts.get(base) ?? 0;
    counts.set(base, count + 1);
    headings.add(count === 0 ? base : `${base}-${count}`);
  }
  return headings;
}

function stripFencedCodeBlocks(markdown) {
  const lines = [];
  let inFence = false;
  for (const line of markdown.split('\n')) {
    if (/^```/.test(line.trim())) {
      inFence = !inFence;
      lines.push('');
      continue;
    }
    lines.push(inFence ? '' : line);
  }
  return lines.join('\n');
}

export function checkSkillIntegrity(root) {
  const findings = [];
  const skillsDir = resolve(root, SKILL_FILES_ROOT);
  const mdFiles = walkMarkdownFiles(skillsDir).sort();
  const headingsCache = new Map();

  function getHeadings(filePath) {
    if (!headingsCache.has(filePath)) {
      const content = readFileSync(filePath, 'utf8');
      headingsCache.set(filePath, extractHeadings(content));
    }
    return headingsCache.get(filePath);
  }

  for (const filePath of mdFiles) {
    const relPath = relative(root, filePath).split('\\').join('/');
    const content = readFileSync(filePath, 'utf8');

    // Check body line count on SKILL.md files (schema is checked by validate-skills.mjs).
    if (posix.basename(relPath) === 'SKILL.md') {
      const fmMatch = /^---\r?\n[\s\S]*?\r?\n---\r?\n?([\s\S]*)$/.exec(content);
      if (!fmMatch) {
        findings.push({
          severity: 'error',
          rule: 'skill-frontmatter',
          file: relPath,
          message: 'Missing YAML frontmatter (`---` block).',
        });
      } else {
        const bodyLines = fmMatch[1].trim().split('\n').length;
        if (bodyLines > SKILL_LIMITS.bodyLines) {
          findings.push({
            severity: 'warning',
            rule: 'skill-length',
            file: relPath,
            message: `SKILL.md body is ${bodyLines} lines (recommended max ${SKILL_LIMITS.bodyLines}); move detail into references/.`,
          });
        }
      }
    }

    // 1. Check relative Markdown links and heading anchors inside skills/.
    const stripped = stripFencedCodeBlocks(content);
    const linkRe = /(?<!!)\[[^\]]+\]\(([^)\s]+)(?:\s+"[^"]*")?\)/g;
    let linkMatch = linkRe.exec(stripped);
    while (linkMatch !== null) {
      const target = linkMatch[1];
      if (
        !target.startsWith('http://') &&
        !target.startsWith('https://') &&
        !target.startsWith('mailto:')
      ) {
        const [rawFile, anchor] = target.split('#');
        const resolvedTarget = rawFile
          ? resolve(dirname(filePath), rawFile)
          : filePath;
        const resolvedRel = relative(root, resolvedTarget)
          .split('\\')
          .join('/');

        if (!existsSync(resolvedTarget)) {
          findings.push({
            severity: 'error',
            rule: 'skill-broken-link',
            file: relPath,
            message: `Broken relative link \`${target}\` (resolved to \`${resolvedRel}\`).`,
          });
        } else if (anchor && resolvedTarget.endsWith('.md')) {
          const headings = getHeadings(resolvedTarget);
          if (!headings.has(anchor.toLowerCase())) {
            findings.push({
              severity: 'error',
              rule: 'skill-broken-anchor',
              file: relPath,
              message: `Broken heading anchor \`#${anchor}\` in link \`${target}\`.`,
            });
          }
        }
      }
      linkMatch = linkRe.exec(stripped);
    }

    // 2. Check known agent-operability anti-patterns in skills/.
    const lines = content.split('\n');
    for (let idx = 0; idx < lines.length; idx += 1) {
      const line = lines[idx];
      for (const rule of SKILL_ANTI_PATTERNS) {
        if (!rule.pattern.test(line)) {
          continue;
        }
        if (rule.allowIfLineMatches?.test(line)) {
          continue;
        }
        // For module-scope client.initialize(), allow code comments or warning sentences on nearby lines.
        if (rule.id === 'skill-module-scope-initialize') {
          const nearby = lines
            .slice(Math.max(0, idx - 2), Math.min(lines.length, idx + 3))
            .join(' ');
          if (/do not|never|avoid|must wait|optional/i.test(nearby)) {
            continue;
          }
        }
        findings.push({
          severity: 'warning',
          rule: rule.id,
          file: relPath,
          line: idx + 1,
          message: rule.message,
        });
      }

      if (
        DESTRUCTIVE_CLI_LINE_RE.test(line) &&
        !/never pass|require.*approval|explicit user approval/i.test(line)
      ) {
        findings.push({
          severity: 'warning',
          rule: 'skill-destructive-auto-confirm',
          file: relPath,
          line: idx + 1,
          message:
            'Skill shows a destructive `vercel flags` command with `--yes` / `--confirm-name`; ensure explicit user-approval guidance is adjacent.',
        });
      }
    }
  }

  // 3. Check that referenced package names / subpath exports in skills/ exist in packages/.
  const knownExports = collectWorkspaceExports(root);
  for (const filePath of mdFiles) {
    const relPath = relative(root, filePath).split('\\').join('/');
    const content = readFileSync(filePath, 'utf8');
    const importRe =
      /\bfrom\s+['"]((?:flags|@flags-sdk\/vercel|@vercel\/flags-core)(?:\/[^'"]+)?)['"]/g;
    let match = importRe.exec(content);
    while (match !== null) {
      const specifier = match[1];
      if (!knownExports.has(specifier)) {
        findings.push({
          severity: 'error',
          rule: 'skill-unknown-import',
          file: relPath,
          message: `Skill imports \`${specifier}\`, which is not an exported subpath in this repo's packages.`,
        });
      }
      match = importRe.exec(content);
    }
  }

  return findings;
}

export function collectWorkspaceExports(root) {
  const specifiers = new Set();
  const packagesDir = resolve(root, 'packages');
  if (!existsSync(packagesDir)) {
    return specifiers;
  }
  for (const entry of readdirSync(packagesDir, { withFileTypes: true })) {
    if (!entry.isDirectory()) {
      continue;
    }
    const pkgPath = resolve(packagesDir, entry.name, 'package.json');
    if (!existsSync(pkgPath)) {
      continue;
    }
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
      if (!pkg.name) {
        continue;
      }
      specifiers.add(pkg.name);
      if (pkg.exports && typeof pkg.exports === 'object') {
        for (const key of Object.keys(pkg.exports)) {
          if (key === '.') {
            specifiers.add(pkg.name);
          } else if (key.startsWith('./')) {
            specifiers.add(`${pkg.name}/${key.slice(2)}`);
          }
        }
      }
    } catch {
      // package.json validity is checked by validate-packages.mjs
    }
  }
  return specifiers;
}

export function isAgentFacingSourceFile(filePath) {
  const isWatchedPackage = AGENT_FACING_PACKAGE_PREFIXES.some((prefix) =>
    filePath.startsWith(prefix),
  );
  if (!isWatchedPackage) {
    return false;
  }
  return !NON_BEHAVIORAL_FILE_RE.test(filePath);
}

export function analyzeDiff({
  changedFiles,
  diffByFile,
  newErrorMessages = [],
}) {
  const findings = [];
  const touchedSkillFiles = changedFiles.filter((file) =>
    file.startsWith(`${SKILL_FILES_ROOT}/`),
  );
  const touchedAgentPackages = changedFiles.filter(isAgentFacingSourceFile);

  const publicSurfaceChanges = [];
  for (const file of touchedAgentPackages) {
    const patch = diffByFile.get(file) ?? '';
    const isPublicEntrypoint = PUBLIC_ENTRYPOINT_RE.test(file);
    for (const line of patch.split('\n')) {
      if (line.startsWith('+++') || line.startsWith('---')) {
        continue;
      }
      if (ENV_VAR_DIFF_PATTERN.test(line)) {
        publicSurfaceChanges.push({ file, line: line.trim() });
        continue;
      }
      if (!isPublicEntrypoint) {
        continue;
      }
      for (const pattern of PUBLIC_EXPORT_DIFF_PATTERNS) {
        if (pattern.test(line)) {
          publicSurfaceChanges.push({ file, line: line.trim() });
          break;
        }
      }
    }
  }

  if (publicSurfaceChanges.length > 0 && touchedSkillFiles.length === 0) {
    const files = [...new Set(publicSurfaceChanges.map((item) => item.file))];
    findings.push({
      severity: 'warning',
      rule: 'skill-parity',
      file: files[0],
      message: `PR changes public exports, entrypoints, or env vars in ${files.map((f) => `\`${f}\``).join(', ')} without updating \`skills/\`. Verify whether \`skills/flags-sdk/\` or \`skills/vercel-flags/\` needs an update.`,
    });
  }

  // Flag newly thrown errors in agent-facing packages that lack actionable context
  // (e.g. very short generic error strings with no package prefix or remediation hint).
  for (const { file, message } of newErrorMessages) {
    if (
      message.length < 24 &&
      !/\b(?:flags|vercel|FLAGS|OIDC|env)\b/i.test(message)
    ) {
      findings.push({
        severity: 'warning',
        rule: 'error-actionability',
        file,
        message: `New error message \`${message}\` is terse and may not give coding agents enough context to recover.`,
      });
    }
  }

  const recommendMysteryShopper =
    touchedSkillFiles.length > 0 || publicSurfaceChanges.length > 0;

  return {
    findings,
    touchedSkillFiles,
    touchedAgentPackages,
    publicSurfaceChanges,
    recommendMysteryShopper,
  };
}

export function extractNewErrorMessages(file, patch) {
  const results = [];
  const re = /^\+.*throw\s+new\s+\w*Error\s*\(\s*(['"`])([^'"`]+)\1/;
  for (const line of patch.split('\n')) {
    const match = re.exec(line);
    if (match) {
      results.push({ file, message: match[2].trim() });
    }
  }
  return results;
}

export function formatMarkdownSummary({
  findings,
  touchedSkillFiles,
  touchedAgentPackages,
  publicSurfaceChanges,
  recommendMysteryShopper,
}) {
  const errors = findings.filter((f) => f.severity === 'error');
  const warnings = findings.filter((f) => f.severity === 'warning');
  const lines = ['## Agent-UX Check', ''];

  if (errors.length === 0 && warnings.length === 0) {
    lines.push('No Agent-UX issues detected.');
  } else {
    lines.push(
      `Found **${errors.length} error(s)** and **${warnings.length} warning(s)**.`,
    );
    lines.push('');
    for (const f of findings) {
      const icon = f.severity === 'error' ? '❌' : '⚠️';
      const loc = f.line ? `\`${f.file}:${f.line}\`` : `\`${f.file}\``;
      lines.push(`- ${icon} **\`${f.rule}\`** (${loc}): ${f.message}`);
    }
  }

  lines.push('');
  lines.push('### Scope');
  lines.push(
    `- Agent-facing package files changed: **${touchedAgentPackages.length}**`,
  );
  lines.push(`- Skill files changed: **${touchedSkillFiles.length}**`);
  lines.push(
    `- Public API / env-var diff lines detected: **${publicSurfaceChanges.length}**`,
  );

  if (recommendMysteryShopper) {
    lines.push('');
    lines.push(
      '> **Live agent check recommended:** This PR changes skills or public SDK exports/env vars. Consider running a live agent dry-run (e.g. `vercel/evals` `flags-smoke` or `freeform`) before shipping.',
    );
  }

  lines.push('');
  return lines.join('\n');
}

function runCli() {
  const args = parseArgs(process.argv.slice(2));
  const integrityFindings = checkSkillIntegrity(ROOT);

  let changedFiles = [];
  const diffByFile = new Map();
  const newErrorMessages = [];

  if (args.base) {
    const range = `${args.base}...${args.head}`;
    const nameOut = runGit(ROOT, [
      'diff',
      '--name-only',
      '--diff-filter=ACMRT',
      range,
    ]).trim();
    changedFiles = nameOut ? nameOut.split('\n').filter(Boolean) : [];

    for (const file of changedFiles) {
      if (!isAgentFacingSourceFile(file)) {
        continue;
      }
      const patch = runGit(ROOT, ['diff', '-U0', range, '--', file]);
      diffByFile.set(file, patch);
      newErrorMessages.push(...extractNewErrorMessages(file, patch));
    }
  }

  const diffResult = analyzeDiff({
    changedFiles,
    diffByFile,
    newErrorMessages,
  });

  const allFindings = [...integrityFindings, ...diffResult.findings];
  const report = {
    ...diffResult,
    findings: allFindings,
    errorCount: allFindings.filter((f) => f.severity === 'error').length,
    warningCount: allFindings.filter((f) => f.severity === 'warning').length,
  };

  const markdown = formatMarkdownSummary(report);

  if (args.reportFile) {
    writeFileSync(args.reportFile, markdown, 'utf8');
  }
  if (process.env.GITHUB_STEP_SUMMARY) {
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown, 'utf8');
  }

  if (args.json) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(markdown);
  }

  if (report.errorCount > 0) {
    process.exit(1);
  }
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === resolve(import.meta.filename)
) {
  runCli();
}
