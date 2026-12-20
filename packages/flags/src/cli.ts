#!/usr/bin/env node
/**
 * The command `flags` of the Flags SDK.
 *
 * ```sh
 * npx flags typegen            # write the declaration files of the flags files
 * npx flags typegen --check    # fail if a declaration file is not up to date
 * npx flags typegen --resolve  # resolve the merge conflicts of declaration files
 * ```
 */
import { resolve } from 'node:path';
import { parseArgs } from 'node:util';
import {
  generateFlagsFileTypes,
  resolveFlagsFileTypeConflicts,
} from './flags-file/typegen';
import { checkUnusedFlags } from './flags-file/unused';
import { FlagsModuleConflictError } from './lib/find-flags-modules';

const CHECK_USAGE = `Usage: flags check --unused [--dir <directory>] [--ignore <file.flags#export>]

Report flags without a named value import in application JavaScript or TypeScript.
Repeat --ignore for each exception. An obsolete exception also fails the check.`;

function check(args: string[]): number {
  const { values } = parseArgs({
    args,
    options: {
      unused: { type: 'boolean' },
      dir: { type: 'string' },
      ignore: { type: 'string', multiple: true },
      help: { type: 'boolean' },
    },
  });
  if (values.help || !values.unused) {
    console.log(CHECK_USAGE);
    return values.help ? 0 : 2;
  }
  const issues = checkUnusedFlags(
    resolve(values.dir ?? process.cwd()),
    values.ignore,
  );
  for (const issue of issues) {
    console.error(issue);
  }
  return issues.length ? 1 : 0;
}

const USAGE = `Usage: flags typegen [--check | --resolve] [--dir <directory>]

Writes the declaration files of the flags files (e.g. shop.flags.d.ts), and
removes those whose flags file is gone.

Options:
  --check      Write nothing. Fail if a declaration file is not up to date,
               e.g. in CI.
  --resolve    After a merge or a rebase stops: write again each declaration
               file with a conflict whose flags file has no conflict, and
               stage it with git add.
  --dir <dir>  The directory of the application. The default is the current
               directory.
  --help       Show this text.`;

function typegen(args: string[]): number {
  const { values } = parseArgs({
    args,
    options: {
      check: { type: 'boolean', default: false },
      resolve: { type: 'boolean', default: false },
      dir: { type: 'string' },
      help: { type: 'boolean', default: false },
    },
  });
  if (values.help) {
    console.log(USAGE);
    return 0;
  }
  if (values.check && values.resolve) {
    console.error('flags: Use --check or --resolve, not both.');
    return 2;
  }
  const projectDir = resolve(values.dir ?? process.cwd());

  if (values.resolve) {
    const { resolved, removed, blocked } = resolveFlagsFileTypeConflicts({
      projectDir,
    });
    for (const file of resolved) {
      console.log(`Resolved ${file}`);
    }
    for (const file of removed) {
      console.log(`Removed ${file}`);
    }
    for (const { file, reason } of blocked) {
      console.error(`Not resolved ${file}: ${reason}`);
    }
    if (resolved.length + removed.length + blocked.length === 0) {
      console.log('No declaration file of a flags file has a conflict.');
    }
    return blocked.length > 0 ? 1 : 0;
  }

  const { changed, removed, errors } = generateFlagsFileTypes({
    projectDir,
    check: values.check,
  });
  for (const error of errors) {
    console.error(error.message);
  }
  if (values.check) {
    for (const file of changed) {
      console.error(`Not up to date: ${file}`);
    }
    for (const file of removed) {
      console.error(`Its flags file is gone: ${file}`);
    }
    if (changed.length + removed.length > 0) {
      console.error(
        'Run "npx flags typegen" and commit the result. If a formatter changed the files, exclude *.flags.d.ts from the formatter.',
      );
    }
    return changed.length + removed.length + errors.length > 0 ? 1 : 0;
  }
  for (const file of changed) {
    console.log(`Wrote ${file}`);
  }
  for (const file of removed) {
    console.log(`Removed ${file}`);
  }
  return errors.length > 0 ? 1 : 0;
}

function main(argv: string[]): number {
  const [command, ...rest] = argv;
  if (command === 'check') {
    return check(rest);
  }
  if (command === 'typegen') {
    return typegen(rest);
  }
  if (command === undefined || command === '--help' || command === 'help') {
    console.log(`${USAGE}\n\n${CHECK_USAGE}`);
    return command === undefined ? 2 : 0;
  }
  console.error(`flags: Unknown command "${command}".\n\n${USAGE}`);
  return 2;
}

try {
  process.exitCode = main(process.argv.slice(2));
} catch (error) {
  if (error instanceof FlagsModuleConflictError) {
    console.error(error.message);
    process.exitCode = 1;
  } else {
    throw error;
  }
}
