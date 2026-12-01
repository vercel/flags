// Run only in the disposable preview checkout, before building any package.
import { execFileSync } from 'node:child_process';
import { existsSync, globSync, readFileSync, writeFileSync } from 'node:fs';

const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
  encoding: 'utf8',
}).trim();
const suffix = `preview-${sha}`;
const readJson = (path) => JSON.parse(readFileSync(path, 'utf8'));
const writeJson = (path, data) =>
  writeFileSync(path, `${JSON.stringify(data, null, 2)}\n`);
const preFile = '.changeset/pre.json';
const inPreMode = existsSync(preFile) && readJson(preFile).mode === 'pre';

// Changesets v3 requires an entry even for commits with no pending bumps.
writeFileSync(`.changeset/preview-${sha}.md`, '---\n{}\n---\n', { flag: 'wx' });
// Preview tarballs do not need release changelogs or a GitHub token.
const configFile = '.changeset/config.json';
writeJson(configFile, {
  ...readJson(configFile),
  changelog: false,
  commit: false,
});

const args = ['changeset', 'version'];
// Changesets rejects snapshots in pre mode. Apply its normal prerelease
// plan there to retain the branch tag and the correct prerelease counter.
if (!inPreMode) {
  args.push(
    '--snapshot',
    'preview',
    '--snapshot-prerelease-template',
    '{tag}-{commit}',
  );
}
execFileSync('pnpm', args, { stdio: 'inherit' });

// Changesets only stamps packages in the snapshot release plan. Give every
// other public tarball a commit version too, including pre-mode packages.
for (const file of globSync('packages/*/package.json')) {
  const manifest = readJson(file);
  if (manifest.private || manifest.version.endsWith(`-${suffix}`)) {
    continue;
  }
  const separator = manifest.version.includes('-') ? '.' : '-';
  manifest.version = `${manifest.version}${separator}${suffix}`;
  writeJson(file, manifest);
}
