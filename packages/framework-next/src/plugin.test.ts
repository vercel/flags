import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { NextConfig } from 'next';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  modulesFileOf,
  withFlags,
  writeManifest,
  writeModulesFile,
} from './plugin';

afterEach(() => {
  vi.restoreAllMocks();
});

// A phase in which withFlags finds no flags modules
const START = 'phase-production-server';

function resolveConfig(
  config: ReturnType<typeof withFlags<NextConfig>>,
  phase = START,
): Promise<NextConfig> {
  return Promise.resolve(config(phase, { defaultConfig: {} }));
}

function project(files: Record<string, string>) {
  const dir = realpathSync(mkdtempSync(join(tmpdir(), 'flags-next-')));
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(join(dir, file, '..'), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

function readModules(file: string): string[] {
  return JSON.parse(readFileSync(file, 'utf8')).modules;
}

describe('withFlags', () => {
  it('points flags/framework to the binding of Next.js', async () => {
    const config = await resolveConfig(withFlags<NextConfig>({}));

    expect(config.turbopack?.resolveAlias).toEqual({
      'flags/framework': '@flags-sdk/next/binding',
    });
  });

  it('keeps the configuration and its aliases', async () => {
    const config = await resolveConfig(
      withFlags<NextConfig>({
        reactStrictMode: true,
        turbopack: { resolveAlias: { 'my-module': './my-module.ts' } },
      }),
    );

    expect(config.reactStrictMode).toBe(true);
    expect(config.turbopack?.resolveAlias).toEqual({
      'my-module': './my-module.ts',
      'flags/framework': '@flags-sdk/next/binding',
    });
  });

  it('takes a configuration function of the phase', async () => {
    const config = withFlags<NextConfig>(async (phase) => ({
      distDir: phase === START ? 'out' : '.next',
    }));

    const resolved = await resolveConfig(config);
    expect(resolved.distDir).toBe('out');
    expect(resolved.turbopack?.resolveAlias).toEqual({
      'flags/framework': '@flags-sdk/next/binding',
    });
  });

  it('throws for a build with webpack', async () => {
    const config = await resolveConfig(withFlags<NextConfig>({}));

    expect(() => (config.webpack as () => unknown)()).toThrow(
      'flags: withFlags supports only Turbopack.',
    );
  });

  it('runs the loader of the manifest only for the route of this package', async () => {
    const config = await resolveConfig(
      withFlags<NextConfig>({}, { dir: '/app' }),
    );

    const rules = config.turbopack?.rules;
    expect(Object.keys(rules ?? {})).toEqual(['*.js', '*.cjs']);
    expect(rules?.['*.js']).toEqual([
      {
        condition: {
          all: [
            { path: /[\\/]dist[\\/]manifest\.c?js$/ },
            { content: /flags:use-flags-modules/ },
          ],
        },
        loaders: [
          {
            loader: '@flags-sdk/next/manifest-loader',
            options: {
              projectDir: '/app',
              modulesFile: modulesFileOf(process.cwd()),
            },
          },
        ],
      },
    ]);
  });

  it('keeps the rules of the configuration', async () => {
    const own = { loaders: ['my-loader'] };
    const config = await resolveConfig(
      withFlags<NextConfig>({
        turbopack: { rules: { '*.js': own, '*.svg': own } },
      }),
    );

    const rules = config.turbopack?.rules;
    expect(rules?.['*.svg']).toBe(own);
    expect((rules?.['*.js'] as unknown[])[0]).toBe(own);
    expect(rules?.['*.js']).toHaveLength(2);
  });

  it('writes the list of the flags modules for next build', async () => {
    const dir = project({
      'flags.ts': "'use flags';",
      'node_modules/pkg/flags.js': "'use flags';",
    });
    vi.spyOn(process, 'cwd').mockReturnValue(dir);

    await resolveConfig(withFlags<NextConfig>({}), 'phase-production-build');

    expect(readModules(modulesFileOf(dir))).toEqual(['flags.ts']);
  });

  it('keeps the list up to date in next dev', async () => {
    const dir = project({ 'src/page.ts': 'export {};' });
    vi.spyOn(process, 'cwd').mockReturnValue(dir);
    await resolveConfig(withFlags<NextConfig>({}), 'phase-development-server');
    const file = modulesFileOf(dir);
    expect(readModules(file)).toEqual([]);

    // The watch of macOS starts a moment after the call
    await new Promise((resolve) => setTimeout(resolve, 200));
    writeFileSync(join(dir, 'src/flags.ts'), "'use flags';");

    await vi.waitFor(
      () => expect(readModules(file)).toEqual(['src/flags.ts']),
      { timeout: 5000 },
    );
  });

  it('writes nothing in the other phases', async () => {
    const dir = project({ 'flags.ts': "'use flags';" });
    vi.spyOn(process, 'cwd').mockReturnValue(dir);

    await resolveConfig(withFlags<NextConfig>({}));

    expect(existsSync(modulesFileOf(dir))).toBe(false);
  });

  it('writes the manifest after the compile of the build', async () => {
    const own = vi.fn();
    const config = await resolveConfig(
      withFlags<NextConfig>({
        compiler: { runAfterProductionCompile: own },
      }),
    );
    // Without the route of the manifest, there is no file
    const distDir = mkdtempSync(join(tmpdir(), 'flags-next-'));
    const metadata = { distDir, projectDir: distDir };

    await config.compiler?.runAfterProductionCompile?.(metadata);

    expect(own).toHaveBeenCalledWith(metadata);
  });
});

describe('writeModulesFile', () => {
  it('does not write an equal list again', () => {
    const file = join(
      mkdtempSync(join(tmpdir(), 'flags-next-')),
      'a/list.json',
    );
    writeModulesFile(file, ['flags.ts']);
    const written = statSync(file).mtimeMs;

    writeModulesFile(file, ['flags.ts']);

    expect(statSync(file).mtimeMs).toBe(written);
    expect(readModules(file)).toEqual(['flags.ts']);
  });
});

describe('writeManifest', () => {
  function buildWithRoute(get: string) {
    const distDir = mkdtempSync(join(tmpdir(), 'flags-manifest-'));
    const routeDir = join(
      distDir,
      'server/app/.well-known/flags/manifest.json',
    );
    mkdirSync(routeDir, { recursive: true });
    writeFileSync(
      join(routeDir, 'route.js'),
      `exports.routeModule = { userland: { GET: ${get} } };`,
    );
    return distDir;
  }

  it('writes the manifest and does not wait for open connections', async () => {
    // A module which connects when it loads keeps the process open
    const distDir = buildWithRoute(
      'async () => { setInterval(() => {}, 1000); return Response.json({ version: 1 }); }',
    );
    const started = Date.now();

    await writeManifest(distDir, distDir);

    expect(Date.now() - started).toBeLessThan(10_000);
    expect(
      JSON.parse(readFileSync(join(distDir, 'flags-manifest.json'), 'utf8')),
    ).toEqual({ version: 1 });
  });

  it('fails the build with the error of the route', async () => {
    const distDir = buildWithRoute(
      'async () => new Response(null, { status: 500 })',
    );

    await expect(writeManifest(distDir, distDir)).rejects.toThrow(
      'The route returned 500',
    );
  });

  it('removes an old manifest when the route is gone', async () => {
    const distDir = mkdtempSync(join(tmpdir(), 'flags-manifest-'));
    const file = join(distDir, 'flags-manifest.json');
    writeFileSync(file, '{}');

    await writeManifest(distDir, distDir);

    expect(() => readFileSync(file)).toThrow();
  });
});
