import {
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';
import { afterAll, describe, expect, it, vi } from 'vitest';
import type { ResolverParams } from '../index';
import jestTransformer from '../jest-transform';
import { createManifest } from '../manifest';
import { runtime } from '../runtime';
import {
  compileFlagsFile,
  DECLARATION_HEADER,
  declarationFileOf,
  FlagsFileError,
  findSourceModule,
  removeFlagsFileDeclaration,
  writeFlagsFileDeclaration,
  writeFlagsFilesDeclarations,
} from './compile';

// The framework gives no request: each flag gets it from the runtime
vi.mock('next/headers', () => ({
  headers: vi.fn(() => {
    throw new Error('headers() must not be called');
  }),
  cookies: vi.fn(() => {
    throw new Error('cookies() must not be called');
  }),
}));

const here = dirname(fileURLToPath(import.meta.url));
const packageSrc = join(here, '..');
const temporary: string[] = [];

afterAll(() => {
  for (const dir of temporary) {
    rmSync(dir, { recursive: true, force: true });
  }
});

/** A project with files, in the temporary directory of the system */
function project(files: Record<string, string>, base = tmpdir()): string {
  const dir = realpathSync(mkdtempSync(join(base, 'flags-file-')));
  temporary.push(dir);
  for (const [file, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), content);
  }
  return dir;
}

const SHOP_SOURCE = `import type { GetEvaluationContextParams, Provider } from 'flags';

export const provider: Provider = {
  metadata: { name: 'shop' },
  resolveBooleanEvaluation: (key, _defaultValue, context) => ({
    value: key === 'show-banner' && context.slug === 'sale',
  }),
  resolveObjectEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
};

export function getEvaluationContext({
  input,
}: GetEvaluationContextParams<{ slug: string }>) {
  return { slug: input.slug };
}
`;

const PLAIN_SOURCE = `import type { Provider } from 'flags';

export const provider: Provider = {
  metadata: { name: 'plain' },
  resolveBooleanEvaluation: (_key, defaultValue) => ({ value: defaultValue }),
  resolveStringEvaluation: (key) => ({ value: \`plain:\${key}\` }),
};
`;

const SHOP_FLAGS = `source shop

flag showBanner {
  key: "show-banner"
  description: "Shows the banner"
  defaultValue: false
}

flag heroText {
  source: "plain"
  type: "string"
  options: ["a", { value: "b", label: "B" }]
}

flag theme {
  type: "json"
}

flag limit {
  type: "json"
  options: [null, 10]
  defaultValue: null
}
`;

describe('compileFlagsFile', () => {
  it('selects outputs without changing source resolution or diagnostics', () => {
    const projectDir = project({
      'flags/sources/shop.ts': SHOP_SOURCE,
      'src/flags/sources/plain.ts': PLAIN_SOURCE,
    });
    const options = {
      projectDir,
      fileName: join(projectDir, 'app/shop.flags'),
    };
    const { code, declaration, ...metadata } = compileFlagsFile(SHOP_FLAGS, {
      ...options,
      emit: ['code', 'declarations'],
    });
    expect(
      compileFlagsFile(SHOP_FLAGS, { ...options, emit: ['code'] }),
    ).toStrictEqual({ ...metadata, code });
    expect(
      compileFlagsFile(SHOP_FLAGS, { ...options, emit: ['declarations'] }),
    ).toStrictEqual({ ...metadata, declaration });
    expect(
      compileFlagsFile(SHOP_FLAGS, { ...options, emit: [] }),
    ).toStrictEqual(metadata);
    expect(() =>
      compileFlagsFile('source missing\nflag sale {}', {
        ...options,
        emit: [],
      }),
    ).toThrow(FlagsFileError);
  });

  it('compiles a flags file into a module with the source modules', () => {
    const dir = project({
      'flags/sources/shop.ts': SHOP_SOURCE,
      'src/flags/sources/plain.ts': PLAIN_SOURCE,
      'app/shop.flags': SHOP_FLAGS,
    });

    const result = compileFlagsFile(SHOP_FLAGS, {
      emit: ['code', 'declarations'],
      fileName: join(dir, 'app/shop.flags'),
      projectDir: dir,
    });

    expect(result.code).toBe(`// Compiled by the Flags SDK from app/shop.flags
import { flag } from 'flags';
import * as source_0 from "../flags/sources/shop.ts";
import * as source_1 from "../src/flags/sources/plain.ts";

/**
 * Shows the banner
 * @key show-banner
 * @defaultValue false
 */
export const showBanner = flag({ key: "show-banner", source: source_0, type: "boolean", description: "Shows the banner", defaultValue: false });
export const heroText = flag({ key: "heroText", source: source_1, type: "string", options: [{"value":"a"},{"value":"b","label":"B"}] });
export const theme = flag({ key: "theme", source: source_0, type: "json" });
/**
 * @defaultValue null
 */
export const limit = flag({ key: "limit", source: source_0, type: "json", defaultValue: null, options: [{"value":null},{"value":10}] });
`);
    expect(result.sources).toEqual([
      join(dir, 'flags/sources/shop.ts'),
      join(dir, 'src/flags/sources/plain.ts'),
    ]);
    expect(
      result.declaration,
    ).toBe(`${DECLARATION_HEADER} from app/shop.flags. Do not edit. Run "npx flags typegen" after a change.
import type { FlagOfSource, Json } from 'flags';
import type * as source_0 from "../flags/sources/shop";
import type * as source_1 from "../src/flags/sources/plain";

/**
 * Shows the banner
 * @key show-banner
 * @defaultValue false
 */
export declare const showBanner: FlagOfSource<typeof source_0, boolean, "show-banner">;
export declare const heroText: FlagOfSource<typeof source_1, string, "heroText">;
export declare const theme: FlagOfSource<typeof source_0, Json, "theme">;
/**
 * @defaultValue null
 */
export declare const limit: FlagOfSource<typeof source_0, Json, "limit">;

export type ShowBannerValue = boolean;
export type HeroTextValue = string;
export type ThemeValue = Json;
export type LimitValue = Json;
`);
  });

  it('compiles a flags file into stubs without imports for the browser', async () => {
    const dir = project({
      'flags/sources/shop.ts': SHOP_SOURCE,
      'src/flags/sources/plain.ts': PLAIN_SOURCE,
    });

    const result = compileFlagsFile(SHOP_FLAGS, {
      emit: ['code', 'declarations'],
      fileName: join(dir, 'app/shop.flags'),
      projectDir: dir,
      target: 'browser',
    });

    // Only the keys: no other data of the flags, no comments, no file name,
    // and no import of the sources or of the SDK
    expect(result.code).toBe(`// Compiled by the Flags SDK for the browser
function stub(key) {
  const stub = () => {
    throw new Error('flags: The flag "' + key + '" can not be evaluated in the browser. Evaluate it on the server, e.g. in a Server Component, and pass its value to the client. In the browser, a flag has only its key.');
  };
  stub.key = key;
  return stub;
}

export const showBanner = /* @__PURE__ */ stub("show-banner");
export const heroText = /* @__PURE__ */ stub("heroText");
export const theme = /* @__PURE__ */ stub("theme");
export const limit = /* @__PURE__ */ stub("limit");
`);

    const file = join(dir, 'shop.browser.mjs');
    writeFileSync(file, result.code);
    const module = await import(file);
    expect(module.showBanner.key).toBe('show-banner');
    expect(Object.keys(module.showBanner)).toEqual(['key']);
    expect(() => module.showBanner()).toThrow(
      'flags: The flag "show-banner" can not be evaluated in the browser.',
    );
  });

  it('gives the stub of the browser a free name', () => {
    const text = 'source shop\n\nflag stub\n';
    const dir = project({ 'flags/sources/shop.ts': SHOP_SOURCE });

    const { code } = compileFlagsFile(text, {
      emit: ['code'],
      fileName: join(dir, 'shop.flags'),
      projectDir: dir,
      target: 'browser',
    });

    expect(code).toContain('function _stub(key) {');
    expect(code).toContain(
      'export const stub = /* @__PURE__ */ _stub("stub");',
    );
  });

  it('compiles a flags file into a CommonJS module like the ES module', () => {
    const text =
      'source shop\n\nflag zeta\n\nflag alpha {\n  description: "A"\n}\n\nflag Beta\n';
    const dir = project({ 'flags/sources/shop.ts': SHOP_SOURCE });

    const { code } = compileFlagsFile(text, {
      emit: ['code'],
      fileName: join(dir, 'shop.flags'),
      projectDir: dir,
      format: 'commonjs',
    });

    // __esModule, and the exports in the order of the names, as in the
    // namespace of an ES module
    expect(code).toBe(`'use strict';
// Compiled by the Flags SDK from shop.flags
Object.defineProperty(exports, '__esModule', { value: true });
const { flag } = require('flags');
const source_0 = require("./flags/sources/shop.ts");

exports.Beta = flag({ key: "Beta", source: source_0, type: "boolean" });
/**
 * A
 */
exports.alpha = flag({ key: "alpha", source: source_0, type: "boolean", description: "A" });
exports.zeta = flag({ key: "zeta", source: source_0, type: "boolean" });
`);

    // Run it: its exports have the keys of the namespace of the ES module
    const exports: Record<string, unknown> = {};
    const require = (id: string) =>
      id === 'flags' ? { flag: (options: unknown) => options } : {};
    new Function('exports', 'require', code)(exports, require);
    const namespace = Object.keys({ zeta: 1, alpha: 2, Beta: 3 }).sort();
    expect(Object.keys(exports)).toEqual(namespace);
    expect(Object.keys(exports)).toEqual(['Beta', 'alpha', 'zeta']);
    expect((exports as { __esModule?: unknown }).__esModule).toBe(true);
  });

  it('gives the bindings of the generated code names which no flag has', () => {
    const text =
      'source plain\n\nflag flag\n\nflag source_0\n\nflag _flag\n\nflag FlagOfSource\n';
    const dir = project({
      'flags/sources/plain.ts': PLAIN_SOURCE,
      'page.ts': `import { _flag, flag, FlagOfSource, source_0 } from './names.flags';

export async function page(): Promise<boolean[]> {
  return [await flag(), await source_0(), await _flag(), await FlagOfSource()];
}
`,
    });
    const fileName = join(dir, 'names.flags');

    const { code, declaration } = compileFlagsFile(text, {
      emit: ['code', 'declarations'],
      fileName,
      projectDir: dir,
    });
    expect(code).toBe(`// Compiled by the Flags SDK from names.flags
import { flag as __flag } from 'flags';
import * as _source_0 from "./flags/sources/plain.ts";

export const flag = __flag({ key: "flag", source: _source_0, type: "boolean" });
export const source_0 = __flag({ key: "source_0", source: _source_0, type: "boolean" });
export const _flag = __flag({ key: "_flag", source: _source_0, type: "boolean" });
export const FlagOfSource = __flag({ key: "FlagOfSource", source: _source_0, type: "boolean" });
`);
    writeFlagsFileDeclaration(fileName, declaration);
    expect(typeErrors(dir, 'page.ts')).toEqual([]);

    // The CommonJS module runs, and each flag gets its options
    const commonJs = compileFlagsFile(text, {
      emit: ['code', 'declarations'],
      fileName,
      projectDir: dir,
      format: 'commonjs',
    });
    const exports: Record<string, unknown> = {};
    const source = { adapter: {} };
    const require = (id: string) =>
      id === 'flags' ? { flag: (options: unknown) => options } : source;
    new Function('exports', 'require', commonJs.code)(exports, require);
    expect(exports).toEqual({
      FlagOfSource: { key: 'FlagOfSource', source, type: 'boolean' },
      _flag: { key: '_flag', source, type: 'boolean' },
      flag: { key: 'flag', source, type: 'boolean' },
      source_0: { key: 'source_0', source, type: 'boolean' },
    });
  });

  it('types a flag with additionalOptions: false as the union of its options', () => {
    const text = `source plain

flag phase {
  type: "string"
  options: ["alpha", { value: "beta", label: "Beta" }]
  defaultValue: "alpha"
  additionalOptions: false
}

flag tier {
  type: "json"
  options: [null, 10, { value: { name: "pro", seats: [1, 2] } }]
  defaultValue: null
  additionalOptions: false
}
`;
    const dir = project({
      'flags/sources/plain.ts': PLAIN_SOURCE,
      'page.ts': `import type { FlagValue } from 'flags';
import { phase, tier } from './app.flags';

type Phase = FlagValue<typeof phase>;

export async function page(): Promise<Phase> {
  const value = await phase();
  switch (value) {
    case 'alpha':
      return value;
    case 'beta':
      return value;
    default: {
      // The union is exhaustive
      const never: never = value;
      return never;
    }
  }
}

export async function seats(): Promise<number> {
  const value: FlagValue<typeof tier> = await tier();
  if (typeof value === 'object' && value !== null) {
    return value.seats.length;
  }
  return value ?? 0;
}

// @ts-expect-error "gamma" is not an option
export const wrong: FlagValue<typeof phase> = 'gamma';
`,
    });
    const fileName = join(dir, 'app.flags');

    const { code, declaration } = compileFlagsFile(text, {
      emit: ['code', 'declarations'],
      fileName,
      projectDir: dir,
    });

    expect(code).toContain(
      'export const phase = flag({ key: "phase", source: source_0, type: "string", defaultValue: "alpha", options: [{"value":"alpha"},{"value":"beta","label":"Beta"}], additionalOptions: false });',
    );
    expect(declaration).toContain(`import type { FlagOfSource } from 'flags';`);
    expect(declaration).toContain(
      'export declare const phase: FlagOfSource<typeof source_0, "alpha" | "beta", "phase">;',
    );
    expect(declaration).toContain(
      'export declare const tier: FlagOfSource<typeof source_0, null | 10 | { readonly "name": "pro"; readonly "seats": readonly [1, 2] }, "tier">;',
    );
    writeFlagsFileDeclaration(fileName, declaration);
    expect(typeErrors(dir, 'page.ts')).toEqual([]);
  });

  it('types a json flag with a schema as the type of the schema', () => {
    const text = `source plain

flag openaiByokBaseUrlAllowedTeamIds {
  key: "openai-byok-base-url-allowed-team-ids"
  type: "json"
  schema: { type: "array", items: { type: "string" } }
  defaultValue: ["vercelians"]
}

flag flatRateCdnTier {
  key: "flat-rate-cdn-tier"
  type: "json"
  schema: { enum: ["base", "standard", "advanced", null] }
  defaultValue: null
}

flag plan {
  type: "json"
  schema: {
    type: "object"
    properties: { name: { type: "string" }, seats: { type: ["integer", "null"] } }
    required: ["name"]
    additionalProperties: false
  }
  defaultValue: { name: "hobby", seats: null }
}
`;
    const dir = project({
      'flags/sources/plain.ts': PLAIN_SOURCE,
      'page.ts': `import type { FlagValue } from 'flags';
import { flatRateCdnTier, openaiByokBaseUrlAllowedTeamIds, plan } from './app.flags';

export async function isAllowed(teamId: string): Promise<boolean> {
  const teamIds = await openaiByokBaseUrlAllowedTeamIds();
  return teamIds.includes(teamId);
}

export async function tier(): Promise<'base' | 'standard' | 'advanced' | null> {
  return flatRateCdnTier();
}

export async function seats(): Promise<number> {
  const value: FlagValue<typeof plan> = await plan();
  return value.seats ?? 0;
}

// @ts-expect-error "premium" is not in the enum
export const wrong: FlagValue<typeof flatRateCdnTier> = 'premium';
`,
    });
    const fileName = join(dir, 'app.flags');

    const { code, declaration } = compileFlagsFile(text, {
      emit: ['code', 'declarations'],
      fileName,
      projectDir: dir,
    });

    expect(code).toContain(
      'schema: {"type":"array","items":{"type":"string"}} });',
    );
    expect(declaration).toContain(
      'export declare const openaiByokBaseUrlAllowedTeamIds: FlagOfSource<typeof source_0, readonly string[], "openai-byok-base-url-allowed-team-ids">;',
    );
    expect(declaration).toContain(
      'export declare const flatRateCdnTier: FlagOfSource<typeof source_0, "base" | "standard" | "advanced" | null, "flat-rate-cdn-tier">;',
    );
    expect(declaration).toContain(
      'export declare const plan: FlagOfSource<typeof source_0, { readonly "name": string; readonly "seats"?: number | null }, "plan">;',
    );
    writeFlagsFileDeclaration(fileName, declaration);
    expect(typeErrors(dir, 'page.ts')).toEqual([]);
  });

  it('types the resolvers of a TypedInMemoryProvider with the flags of its flags file', async () => {
    const text = `source code

flag qaTester {
  key: "qa-tester"
  defaultValue: false
}

flag phase {
  type: "string"
  options: ["off", "beta", "ga"]
  defaultValue: "off"
  additionalOptions: false
}

flag allowedTeams {
  key: "allowed-teams"
  type: "json"
  schema: { type: "array", items: { type: "string" } }
  defaultValue: []
}
`;
    // The source module and the flags file import the types of each other
    const source = `import { type GetEvaluationContextParams, TypedInMemoryProvider } from 'flags';
import type * as codeFlags from '../../code.flags';

export const provider = new TypedInMemoryProvider<typeof codeFlags>({
  'qa-tester': (context) => context.email?.endsWith('@vercel.com') ?? false,
  phase: 'beta',
  'allowed-teams': async (context) => (context.team ? [context.team] : []),
});

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  return {
    email: request.cookies.get('email')?.value,
    team: request.headers.get('x-team') ?? undefined,
  };
}
`;
    const dir = project({
      'flags/sources/code.ts': source,
      'page.ts': `import { phase, qaTester } from './code.flags';

export async function page(): Promise<string> {
  const value: 'off' | 'beta' | 'ga' = await phase();
  return (await qaTester()) ? value : 'off';
}
`,
      'wrong.ts': `import { TypedInMemoryProvider } from 'flags';
import type * as codeFlags from './code.flags';

// @ts-expect-error a resolver for each flag is required
export const missing = new TypedInMemoryProvider<typeof codeFlags>({
  'qa-tester': true,
  phase: 'ga',
});

export const wrongContext = new TypedInMemoryProvider<typeof codeFlags>({
  // @ts-expect-error the context of the source has no "plan"
  'qa-tester': (context) => context.plan === 'pro',
  phase: 'ga',
  'allowed-teams': [],
});

export const wrongValue = new TypedInMemoryProvider<typeof codeFlags>({
  'qa-tester': true,
  // @ts-expect-error "alpha" is not an option of phase
  phase: 'alpha',
  'allowed-teams': [],
});
`,
    });
    const fileName = join(dir, 'code.flags');
    const { declaration } = compileFlagsFile(text, {
      emit: ['declarations'],
      fileName,
      projectDir: dir,
    });
    expect(declaration).toContain(
      'export declare const qaTester: FlagOfSource<typeof source_0, boolean, "qa-tester">;',
    );
    writeFlagsFileDeclaration(fileName, declaration);
    expect(typeErrors(dir, 'page.ts')).toEqual([]);
    expect(typeErrors(dir, 'wrong.ts')).toEqual([]);
    expect(typeErrors(dir, 'flags/sources/code.ts')).toEqual([]);
  });

  it('makes the context of a resolver optional when the source can return undefined', () => {
    const text =
      'source maybe\n\nflag beta {\n  key: "beta"\n  defaultValue: false\n}\n';
    const dir = project({
      // Without the cookie, the provider gets {}
      'flags/sources/maybe.ts': `import { type GetEvaluationContextParams, TypedInMemoryProvider } from 'flags';
import type * as maybeFlags from '../../maybe.flags';

export const provider = new TypedInMemoryProvider<typeof maybeFlags>({
  beta: (context) => context.id?.startsWith('beta-') ?? false,
});

export function getEvaluationContext({ request }: GetEvaluationContextParams) {
  const id = request.cookies.get('id')?.value;
  return id ? { id, plan: 'pro' } : undefined;
}
`,
      'wrong.ts': `import { TypedInMemoryProvider } from 'flags';
import type * as maybeFlags from './maybe.flags';

export const provider = new TypedInMemoryProvider<typeof maybeFlags>({
  // @ts-expect-error "id" is missing without the cookie
  beta: (context) => context.id.startsWith('beta-'),
});
`,
    });
    const fileName = join(dir, 'maybe.flags');
    const { declaration } = compileFlagsFile(text, {
      emit: ['declarations'],
      fileName,
      projectDir: dir,
    });
    writeFlagsFileDeclaration(fileName, declaration);
    expect(typeErrors(dir, 'flags/sources/maybe.ts')).toEqual([]);
    expect(typeErrors(dir, 'wrong.ts')).toEqual([]);
  });

  it('gives each flag its own type with its literal key', () => {
    const text =
      'source plain\n\nflag qaTester {\n  key: "qa-tester"\n}\n\nflag beta\n\nflag heroText {\n  type: "string"\n}\n';
    const dir = project({
      'flags/sources/plain.ts': PLAIN_SOURCE,
      'page.ts': `import type { AnyFlag, Flag } from 'flags';
import { beta, heroText, qaTester } from './app.flags';

// A constant with the key of a flag
export const key: (typeof qaTester)['key'] = 'qa-tester';
// @ts-expect-error not the key of qaTester
export const wrongKey: (typeof qaTester)['key'] = 'beta';

// A parameter with the type of one flag accepts only that flag
export function onlyQaTester(f: typeof qaTester): string {
  return f.key;
}
onlyQaTester(qaTester);
// @ts-expect-error another flag has another type
onlyQaTester(beta);

// Flag<…> and AnyFlag accept other flags too
export function anyBoolean(f: Flag<boolean>): string {
  return f.key;
}
export function any(f: AnyFlag): string {
  return f.key;
}
anyBoolean(qaTester);
anyBoolean(beta);
any(heroText);
`,
    });
    const fileName = join(dir, 'app.flags');
    const { declaration } = compileFlagsFile(text, {
      emit: ['declarations'],
      fileName,
      projectDir: dir,
    });
    writeFlagsFileDeclaration(fileName, declaration);
    expect(typeErrors(dir, 'page.ts')).toEqual([]);
  });

  it('throws for a source without a source module', () => {
    const dir = project({ 'shop.flags': 'source shop\n\nflag a\n' });

    expect(() =>
      compileFlagsFile('source shop\n\nflag a\n', {
        emit: ['code', 'declarations'],
        fileName: join(dir, 'shop.flags'),
        projectDir: dir,
      }),
    ).toThrow(`shop.flags:1:8 - error: The source "shop" needs a source module, e.g. flags/sources/shop.ts or src/flags/sources/shop.ts.

  source shop
         ~~~~`);
  });

  it('throws one FlagsFileError with each error of the file', () => {
    const dir = project({ 'flags/sources/shop.ts': PLAIN_SOURCE });
    const text =
      'source shop\n\nflag a {\n  defualtValue: true\n}\n\nflag b {\n  type: "text"\n}\n';

    let error: unknown;
    try {
      compileFlagsFile(text, {
        emit: ['code', 'declarations'],
        fileName: join(dir, 'shop.flags'),
        projectDir: dir,
      });
    } catch (caught) {
      error = caught;
    }

    expect(error).toBeInstanceOf(FlagsFileError);
    expect((error as FlagsFileError).diagnostics).toHaveLength(2);
    expect((error as Error).message).toContain(
      'shop.flags:4:3 - error: Unknown field "defualtValue" in the flag "a". Did you mean "defaultValue"?',
    );
    expect((error as Error).message).toContain(
      'shop.flags:8:9 - error: "type" must be "boolean", "string", "number", "json".',
    );
  });

  it('gives the warnings, and compiles the file', () => {
    const dir = project({ 'flags/sources/shop.ts': PLAIN_SOURCE });
    const result = compileFlagsFile(
      'source shop\nflag a {\n  type: "string"\n  options: ["x"]\n  defaultValue: "y"\n}\n',
      {
        emit: ['code', 'declarations'],
        fileName: join(dir, 'shop.flags'),
        projectDir: dir,
      },
    );
    expect(result.warnings).toMatchObject([
      { message: '"defaultValue" is not one of the options of "a".' },
    ]);
  });

  it('finds the source module in the project before src', () => {
    const dir = project({
      'flags/sources/shop.mjs': '',
      'src/flags/sources/shop.ts': '',
      'src/flags/sources/cms.tsx': '',
    });
    expect(findSourceModule(dir, 'shop')).toBe(
      join(dir, 'flags/sources/shop.mjs'),
    );
    expect(findSourceModule(dir, 'cms')).toBe(
      join(dir, 'src/flags/sources/cms.tsx'),
    );
    expect(findSourceModule(dir, 'other')).toBeUndefined();
  });
});

/** The type errors of a file of a project, with the flags package */
function typeErrors(dir: string, file: string): string[] {
  const program = ts.createProgram([join(dir, file)], {
    strict: true,
    noEmit: true,
    skipLibCheck: true,
    target: ts.ScriptTarget.ES2022,
    module: ts.ModuleKind.ESNext,
    moduleResolution: ts.ModuleResolutionKind.Bundler,
    lib: ['lib.es2022.d.ts', 'lib.dom.d.ts'],
    // The types of Node.js, e.g. for the request of the Pages Router
    typeRoots: [join(packageSrc, '..', 'node_modules', '@types')],
    types: ['node'],
    paths: {
      flags: [join(packageSrc, 'index.ts')],
      'flags/framework': [join(packageSrc, 'framework-module.ts')],
    },
    resolveJsonModule: true,
  });
  return ts
    .getPreEmitDiagnostics(program)
    .filter((diagnostic) => diagnostic.file?.fileName.startsWith(dir))
    .map((diagnostic) => {
      const { line } = ts.getLineAndCharacterOfPosition(
        diagnostic.file as ts.SourceFile,
        diagnostic.start ?? 0,
      );
      const message = ts.flattenDiagnosticMessageText(
        diagnostic.messageText,
        '\n',
      );
      return `${diagnostic.file?.fileName.slice(dir.length + 1)}:${line + 1}: ${message}`;
    });
}

describe('the path of a flags file in the generated code', () => {
  const terminators = ['\n', '\r', '\u2028', '\u2029'];
  // Each line terminator of ECMAScript ends a line comment
  const lines = (code: string) => code.split(/[\n\r\u2028\u2029]/);

  it.each(
    terminators.map((t) => [JSON.stringify(t), t]),
  )('escapes the line terminator %s in a file name and a directory name', (_label, terminator) => {
    const dir = project({ 'flags/sources/shop.ts': PLAIN_SOURCE });
    const payload = `${terminator}globalThis.__flagsInjected = true;${terminator}`;
    const fileName = join(dir, `evil${payload}dir`, `a${payload}.flags`);

    const { code, declaration } = compileFlagsFile('source shop\n\nflag a\n', {
      emit: ['code', 'declarations'],
      fileName,
      projectDir: dir,
    });

    const { code: commonJs } = compileFlagsFile('source shop\n\nflag a\n', {
      emit: ['code'],
      fileName,
      projectDir: dir,
      format: 'commonjs',
    });

    // The comment stays one line, and no line starts with the payload
    for (const output of [code, declaration, commonJs]) {
      expect(output).toContain('globalThis.__flagsInjected');
      expect(
        lines(output).some((line) =>
          line.startsWith('globalThis.__flagsInjected'),
        ),
      ).toBe(false);
    }
    expect(lines(code)[0]).toMatch(/^\/\/ Compiled by the Flags SDK from evil/);
    expect(lines(code)[1]).toBe(`import { flag } from 'flags';`);
    expect(lines(declaration)[1]).toBe(
      `import type { FlagOfSource } from 'flags';`,
    );
  });

  it('runs no code from the name of a directory when the module is imported', async () => {
    const dir = project(
      { 'flags/sources/plain.ts': PLAIN_SOURCE },
      join(packageSrc, '__fixtures__'),
    );
    const directory = join(dir, 'x\nglobalThis.__flagsInjected = true;\n');
    mkdirSync(directory, { recursive: true });
    const fileName = join(directory, 'app.flags');
    const { code } = compileFlagsFile('source plain\n\nflag a\n', {
      emit: ['code'],
      fileName,
      projectDir: dir,
    });
    const index = join(packageSrc, 'index.ts').split('\\').join('/');
    writeFileSync(
      join(dir, 'app.flags.ts'),
      code
        .replace(`from 'flags'`, `from ${JSON.stringify(index)}`)
        .replace(
          /from "\.\.\/flags\/sources\/plain\.ts"/,
          `from "./flags/sources/plain"`,
        ),
    );

    const module = await import(join(dir, 'app.flags.ts'));

    expect(module.a.key).toBe('a');
    expect(
      (globalThis as { __flagsInjected?: unknown }).__flagsInjected,
    ).toBeUndefined();
  });
});

describe('the compiled module', () => {
  it('declares flags which evaluate with their sources, and which the manifest describes', async () => {
    // In the package, so that the bundler of the tests resolves its imports
    const dir = project(
      {
        'flags/sources/shop.ts': SHOP_SOURCE,
        'src/flags/sources/plain.ts': PLAIN_SOURCE,
      },
      join(packageSrc, '__fixtures__'),
    );
    const fileName = join(dir, 'shop.flags');
    const { code } = compileFlagsFile(SHOP_FLAGS, {
      emit: ['code'],
      fileName,
      projectDir: dir,
    });
    const index = join(packageSrc, 'index.ts').split('\\').join('/');
    writeFileSync(
      join(dir, 'shop.flags.ts'),
      code
        .replace(`from 'flags'`, `from ${JSON.stringify(index)}`)
        .replaceAll('.ts";', '";'),
    );
    const module = await import(join(dir, 'shop.flags.ts'));

    await runtime.onInvoke(new Request('https://shop.example/'), async () => {
      await expect(
        module.showBanner({ input: { slug: 'sale' } }),
      ).resolves.toBe(true);
      await expect(module.heroText()).resolves.toBe('plain:heroText');
    });

    const shop = await import(join(dir, 'flags/sources/shop.ts'));
    const manifest = createManifest([
      { id: 'shop.flags', exports: { ...module } },
      { id: 'flags/sources/shop.ts', exports: { ...shop } },
    ]);
    expect(manifest.definitions['show-banner']).toEqual({
      type: 'boolean',
      defaultValue: false,
      description: 'Shows the banner',
      declaredInCode: true,
      source: 'shop',
      declarations: [{ module: 'shop.flags', export: 'showBanner' }],
    });
    // The declared type, without a defaultValue or options
    expect(manifest.definitions.theme?.type).toBe('json');
  });
});

describe('the declaration file', () => {
  it('gives each flag the types of its source', () => {
    const dir = project({
      'flags/sources/shop.ts': SHOP_SOURCE,
      'src/flags/sources/plain.ts': PLAIN_SOURCE,
      'app/page.ts': `import type { Json } from 'flags';
import { heroText, showBanner, theme } from './shop.flags';

export async function page() {
  const banner: boolean = await showBanner({ input: { slug: 'sale' } });
  // @ts-expect-error the input of the source shop is required
  await showBanner();
  const hero: string = await heroText();
  // @ts-expect-error the source plain has no input
  await heroText({ input: { slug: 'sale' } });
  const value: Json = await theme({ input: { slug: 'x' } });
  // @ts-expect-error the value of heroText is a string
  const wrong: number = await heroText();
  return [banner, hero, value, wrong];
}
`,
    });
    const fileName = join(dir, 'app/shop.flags');
    const { declaration } = compileFlagsFile(SHOP_FLAGS, {
      emit: ['declarations'],
      fileName,
      projectDir: dir,
    });
    writeFlagsFileDeclaration(fileName, declaration);

    expect(typeErrors(dir, 'app/page.ts')).toEqual([]);
  });

  it('is written next to the flags file, and only if it changed', () => {
    const dir = project({});
    const fileName = join(dir, 'shop.flags');
    const declaration = `${DECLARATION_HEADER} from shop.flags. Do not edit.\n`;

    writeFlagsFileDeclaration(fileName, declaration);
    expect(declarationFileOf(fileName)).toBe(join(dir, 'shop.flags.d.ts'));
    expect(readFileSync(join(dir, 'shop.flags.d.ts'), 'utf8')).toBe(
      declaration,
    );

    removeFlagsFileDeclaration(fileName);
    expect(existsSync(join(dir, 'shop.flags.d.ts'))).toBe(false);
  });

  it('does not write through or remove a symbolic link', () => {
    const outside = project({ 'target.txt': `${DECLARATION_HEADER}\n` });
    const dir = project({});
    const fileName = join(dir, 'shop.flags');
    symlinkSync(join(outside, 'target.txt'), join(dir, 'shop.flags.d.ts'));

    writeFlagsFileDeclaration(fileName, `${DECLARATION_HEADER} new\n`);
    removeFlagsFileDeclaration(fileName);

    expect(readFileSync(join(outside, 'target.txt'), 'utf8')).toBe(
      `${DECLARATION_HEADER}\n`,
    );
    expect(lstatSync(join(dir, 'shop.flags.d.ts')).isSymbolicLink()).toBe(true);
  });

  it('does not replace or remove a file which the SDK did not write', () => {
    const dir = project({ 'shop.flags.d.ts': 'export declare const a: 1;\n' });
    const fileName = join(dir, 'shop.flags');

    writeFlagsFileDeclaration(fileName, `${DECLARATION_HEADER}\n`);
    removeFlagsFileDeclaration(fileName);

    expect(readFileSync(join(dir, 'shop.flags.d.ts'), 'utf8')).toBe(
      'export declare const a: 1;\n',
    );
  });

  it('is written for each flags file of a project, with the errors of the others', () => {
    const dir = project({
      'flags/sources/shop.ts': PLAIN_SOURCE,
      'a.flags': 'source shop\nflag a\n',
      'b.flags': 'source missing\nflag b\n',
      'c.flags.ts': '',
    });

    const errors = writeFlagsFilesDeclarations(dir, [
      'a.flags',
      'b.flags',
      'c.flags.ts',
    ]);

    expect(existsSync(join(dir, 'a.flags.d.ts'))).toBe(true);
    expect(existsSync(join(dir, 'b.flags.d.ts'))).toBe(false);
    expect(errors.map((error) => error.fileName)).toEqual(['b.flags']);
  });
});
it('selects the file or flag context and permits null', () => {
  const projectDir = project({
    'flags/sources/shop.ts': SHOP_SOURCE,
    'flags/contexts/team.ts': '',
    'flags/contexts/user.ts': '',
  });
  const result = compileFlagsFile(
    `source shop
context team
flag a { defaultValue: false }
flag b { context: "user", defaultValue: false }
flag c { context: null, defaultValue: false }`,
    {
      emit: ['code', 'declarations'],
      projectDir,
      fileName: join(projectDir, 'test.flags'),
    },
  );
  expect(result.code).toContain('getEvaluationContext: undefined');
  expect(result.declaration).toContain('contexts/team');
  expect(result.declaration).toContain('contexts/user');
  expect(result.declaration).toContain('FlagOfSource<{},');
});
it('passes exposure options and origin through to the runtime', () => {
  const projectDir = project({ 'flags/sources/shop.ts': SHOP_SOURCE });
  const result = compileFlagsFile(
    `source shop
flag banner {providerOptions: {experimental_exposureLogging:false},origin:"https://example.com"}`,
    {
      emit: ['code', 'declarations'],
      projectDir,
      fileName: join(projectDir, 'test.flags'),
    },
  );
  expect(result.code).toContain('experimental_exposureLogging');
  expect(result.code).toContain('https://example.com');
});
it('runs a local resolver with the selected context', async () => {
  const projectDir = project({
    'flags/resolvers/banner.ts': '',
    'flags/contexts/team.ts': '',
  });
  const { code } = compileFlagsFile(
    `context team
flag banner {resolver:"banner", key:"banner-key"}
flag other {resolver:"banner"}`,
    {
      emit: ['code'],
      projectDir,
      fileName: join(projectDir, 'test.flags'),
      format: 'commonjs',
    },
  );
  const exports: Record<string, () => Promise<boolean>> = {};
  const sdk = await import('../flag');
  const load = (id: string) => {
    if (id === 'flags') {
      return sdk;
    }
    if (id.includes('contexts')) {
      return { getEvaluationContext: () => ({ enabled: true }) };
    }
    return {
      resolve: ({
        key,
        entities,
      }: {
        key: string;
        entities: { enabled: boolean };
      }) => entities.enabled && key === 'banner-key',
    };
  };
  new Function('exports', 'require', code)(exports, load);
  expect(
    await runtime.onInvoke(new Request('https://example.com'), () =>
      Promise.all([exports.banner!(), exports.other!()]),
    ),
  ).toEqual([true, false]);
});
it('reads provider details on demand and returns the public value', async () => {
  const projectDir = project({
    'flags/resolvers/banner.ts': '',
    'flags/sources/shop.ts': '',
  });
  const { code } = compileFlagsFile(
    `source shop
flag banner {key:"banner-key", resolver:"banner"}
flag skip {resolver:"banner"}`,
    {
      emit: ['code'],
      projectDir,
      fileName: join(projectDir, 'test.flags'),
      format: 'commonjs',
    },
  );
  const exports: Record<string, () => Promise<boolean>> = {};
  const sdk = await import('../flag');
  const resolveBooleanEvaluation = vi.fn(() => ({
    value: false,
    variant: 'test',
  }));
  const resolve = vi
    .fn()
    .mockResolvedValueOnce(false)
    .mockImplementation(
      async ({ evaluateProvider }: ResolverParams<boolean>) => {
        const [a, b] = await Promise.all([
          evaluateProvider(),
          evaluateProvider(),
        ]);
        const value: boolean = a.value;
        return !value && a === b && a.variant === 'test';
      },
    );
  const load = (id: string) => {
    if (id === 'flags') {
      return sdk;
    }
    if (id.includes('sources')) {
      return {
        provider: { metadata: { name: 'shop' }, resolveBooleanEvaluation },
      };
    }
    return { resolve };
  };
  new Function('exports', 'require', code)(exports, load);
  await runtime.onInvoke(new Request('https://example.com'), async () => {
    expect(await exports.skip!()).toBe(false);
    expect(resolveBooleanEvaluation).not.toHaveBeenCalled();
    expect(await exports.banner!()).toBe(true);
    expect(resolveBooleanEvaluation).toHaveBeenCalledTimes(1);
    expect(resolve.mock.calls.map(([params]) => params.key)).toEqual([
      'skip',
      'banner-key',
    ]);
  });
});

it('compiles a Jest module relative to the configured project root', () => {
  const rootDir = project({ 'flags/sources/shop.ts': SHOP_SOURCE });
  const { code } = jestTransformer.process(
    'source shop\n\nflag banner\n',
    join(rootDir, 'app', 'shop.flags'),
    { config: { rootDir } },
  );
  expect(code).toContain('../flags/sources/shop.ts');
  expect(code).toContain('exports.banner = flag(');
});

it('exports public value types and avoids collisions with flag names', () => {
  const projectDir = project({ 'flags/sources/shop.ts': SHOP_SOURCE });
  const { declaration, code } = compileFlagsFile(
    `source shop
flag layout { type: "string", options: ["a", "b"], defaultValue: "a", additionalOptions: false }
flag LayoutValue
flag enabled`,
    {
      emit: ['code', 'declarations'],
      projectDir,
      fileName: join(projectDir, 'shop.flags'),
    },
  );
  expect(declaration).toContain('export type _LayoutValue = "a" | "b";');
  expect(declaration).toContain('export type EnabledValue = boolean;');
  expect(code).not.toContain('EnabledValue');
});

it('keeps the declared source in the manifest for named and null contexts', async () => {
  const projectDir = project({
    'flags/sources/shop.ts': '',
    'flags/contexts/team.ts': '',
  });
  const { code } = compileFlagsFile(
    `source shop
context team
flag named
flag cleared {context:null}`,
    {
      emit: ['code'],
      projectDir,
      fileName: join(projectDir, 'test.flags'),
      format: 'commonjs',
    },
  );
  const shop = {
    provider: {
      metadata: { name: 'shop' },
      resolveBooleanEvaluation: () => ({ value: true }),
    },
    getEvaluationContext: () => ({ id: 'shop' }),
  };
  const sdk = await import('../flag');
  const exports = {};
  new Function('exports', 'require', code)(exports, (id: string) => {
    if (id === 'flags') {
      return sdk;
    }
    if (id.includes('contexts')) {
      return { getEvaluationContext: () => ({ id: 'team' }) };
    }
    return shop;
  });
  const { definitions } = createManifest([
    { id: 'test.flags', exports },
    { id: 'flags/sources/shop.ts', exports: shop },
  ]);
  expect(definitions.named?.source).toBe('shop');
  expect(definitions.cleared?.source).toBe('shop');
});

it('uses CommonJS defaults for source, context and resolver namespaces', async () => {
  const projectDir = project({
    'flags/sources/shop.cjs': `module.exports = Object.assign({}, {
      provider: { metadata: {name:'shop'}, resolveBooleanEvaluation: (key, fallback, context) => ({value: key === 'named' ? context.id === 'team' : !context?.id}) },
      getEvaluationContext: () => ({id:'original'})
    })`,
    'flags/contexts/team.cjs': `module.exports = Object.assign({}, {getEvaluationContext: () => ({id:'team'})})`,
    'flags/resolvers/local.cjs': `module.exports = Object.assign({}, {resolve: ({key}) => key === 'local'})`,
  });
  const { code } = compileFlagsFile(
    `flag named {source:"shop",context:"team"}
flag cleared {source:"shop",context:null}
flag local {resolver:"local"}`,
    { emit: ['code'], projectDir, fileName: join(projectDir, 'test.flags') },
  );
  const file = join(projectDir, 'test.mjs');
  writeFileSync(
    file,
    code.replace(
      "from 'flags'",
      `from ${JSON.stringify(join(packageSrc, 'index.ts'))}`,
    ),
  );
  const flags = await import(file);
  await runtime.onInvoke(new Request('https://example.com'), async () => {
    expect(await flags.named()).toBe(true);
    expect(await flags.cleared()).toBe(true);
    expect(await flags.local()).toBe(true);
  });
});

it('invalidates the Jest cache when a source, context or resolver moves', () => {
  const paths = [
    'flags/sources/shop',
    'flags/contexts/team',
    'flags/resolvers/banner',
  ];
  const rootDir = project(
    Object.fromEntries(paths.map((path) => [`${path}.ts`, ''])),
  );
  const key = (instrument = false) =>
    jestTransformer.getCacheKey(
      'source shop\ncontext team\nflag banner {resolver:"banner"}',
      join(rootDir, 'test.flags'),
      {
        config: { rootDir },
        configString: JSON.stringify({ rootDir }),
        instrument,
      },
    );
  expect(key()).toBe(key());
  expect(key(true)).not.toBe(key());
  for (const path of paths) {
    const before = key();
    renameSync(join(rootDir, `${path}.ts`), join(rootDir, `${path}.js`));
    expect(key()).not.toBe(before);
  }
});
