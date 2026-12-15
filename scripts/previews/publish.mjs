import {
  appendFileSync,
  globSync,
  lstatSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { resolve } from 'node:path';
import { put } from '@vercel/blob';

const [directory, prefix, sha] = process.argv.slice(2);
const files = globSync(['*.tgz', '*/*.tgz'], { cwd: directory }).sort();
if (!files.length) {
  throw new Error('No preview packages found');
}

const lines = [`Package previews for commit \`${sha}\`:`, ''];
for (const file of files) {
  // Artifact names come from the PR. Accept only package names used in URLs
  // and Markdown. Never extract an archive or execute its contents here.
  if (!/^(?:[a-z0-9][a-z0-9-]*\/)?[a-z0-9][a-z0-9-]*\.tgz$/.test(file)) {
    throw new Error('Invalid package filename in preview artifact');
  }
  const source = resolve(realpathSync(directory), file);
  if (!lstatSync(source).isFile() || realpathSync(source) !== source) {
    throw new Error('Expected a regular tarball file');
  }
  const path = `${prefix}/${file}`;
  const { url } = await put(path, readFileSync(source), {
    access: 'public',
    addRandomSuffix: false,
    // A retry of this upload reads the same immutable Actions artifact.
    allowOverwrite: true,
    contentType: 'application/octet-stream',
  });
  const expected = new URL(path, process.env.PREVIEW_BLOB_ORIGIN).href;
  if (url !== expected) {
    throw new Error('PREVIEW_BLOB_ORIGIN does not match the Blob store');
  }
  const name = file.slice(0, -4);
  lines.push(`- [\`${name.includes('/') ? '@' : ''}${name}\`](${url})`);
}

lines.push(
  '',
  'Copy a package link and install it with `pnpm add <link>`.',
  '',
);
appendFileSync(process.env.GITHUB_STEP_SUMMARY, lines.join('\n'));
