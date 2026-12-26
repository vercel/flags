import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import type { Node, Program } from '@babel/types';
import type { NextConfig } from 'next';
import { CODE_PREFIX, validateHierarchy } from '../index';

const code = /^\[=(\w+)\]$/;
const guard = `/:path*/${CODE_PREFIX}:code/:rest*`;

// Next applies config rewrites after Proxy. Do not allow a second writer
// of a code segment, including a route parameter in that position.
export function checkedRewrites(
  rewrites: NonNullable<NextConfig['rewrites']>,
  routes: Record<string, string[]>,
): NonNullable<NextConfig['rewrites']> {
  return async () => {
    const result = await rewrites();
    const rules = Array.isArray(result)
      ? result
      : [
          ...(result.beforeFiles ?? []),
          ...(result.afterFiles ?? []),
          ...(result.fallback ?? []),
        ];
    for (const { destination } of rules) {
      if (!destination.startsWith('/')) {
        continue;
      }
      const parts = destination.split(/[?#]/)[0]!.slice(1).split('/');
      for (const template of Object.values(routes)) {
        for (const [i, segment] of template.entries()) {
          const part = parts[i];
          if (!part) {
            break;
          }
          if (part.includes(':') || part.includes('*')) {
            throw new Error(
              `precompute: Cannot verify rewrite to "${destination}" before a precomputed segment in /${template.join('/')}`,
            );
          }
          if (code.test(segment)) {
            if (part.startsWith(CODE_PREFIX)) {
              throw new Error(
                `precompute: Only withPrecomputed can rewrite to "${destination}"`,
              );
            }
            break;
          }
          if (part !== segment) {
            break;
          }
        }
      }
    }
    return result;
  };
}

function discover(app: string, extensions: string[]) {
  const routes: Record<string, string[]> = Object.create(null);
  function visit(dir: string, parts: string[]) {
    const entries = readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      if (
        entry.isDirectory() &&
        !entry.name.startsWith('_') &&
        !entry.name.startsWith('.')
      ) {
        visit(join(dir, entry.name), [...parts, entry.name]);
      }
    }
    if (!parts.some((p) => p.startsWith('[='))) {
      return;
    }
    if (
      !extensions.some((ext) => entries.some((e) => e.name === `page.${ext}`))
    ) {
      return;
    }
    const template = parts.filter((p) => !/^\([^)]+\)$/.test(p));
    for (const part of template) {
      if (!code.test(part) && !/^[a-zA-Z0-9_-]+$/.test(part)) {
        throw new Error(
          `precompute: Unsupported precomputed route app/${parts.join('/')}. Use literal segments and [=group].`,
        );
      }
    }
    const path = `/${template.filter((p) => !code.test(p)).join('/')}`;
    if (routes[path]) {
      throw new Error(`precompute: More than one precomputed page for ${path}`);
    }
    routes[path] = template;
  }
  visit(app, []);
  return routes;
}

async function parseFile(file: string) {
  const { parse } = await import('@babel/parser');
  return parse(readFileSync(file, 'utf8'), {
    sourceType: 'module',
    plugins: ['typescript', 'jsx'],
  }).program;
}

function properties(node: Node | null | undefined, label: string) {
  if (node?.type !== 'ObjectExpression') {
    throw new Error(`precompute: Use an object literal for ${label}`);
  }
  const result = new Map<string, Node>();
  for (const prop of node.properties) {
    if (
      prop.type !== 'ObjectProperty' ||
      prop.computed ||
      (prop.key.type !== 'Identifier' && prop.key.type !== 'StringLiteral')
    ) {
      throw new Error(`precompute: Use explicit keys for ${label}`);
    }
    const key = prop.key.type === 'Identifier' ? prop.key.name : prop.key.value;
    if (result.has(key)) {
      throw new Error(`precompute: Duplicate key "${key}" in ${label}`);
    }
    result.set(key, prop.value);
  }
  return result;
}

function declaration(program: Program, name: string) {
  for (const statement of program.body) {
    if (
      statement.type === 'ExportNamedDeclaration' &&
      statement.declaration?.type === 'VariableDeclaration'
    ) {
      for (const variable of statement.declaration.declarations) {
        if (variable.id.type === 'Identifier' && variable.id.name === name) {
          return variable.init;
        }
      }
    }
  }
}

function imported(program: Program, local: string) {
  for (const statement of program.body) {
    if (statement.type !== 'ImportDeclaration') {
      continue;
    }
    for (const spec of statement.specifiers) {
      if (
        spec.type === 'ImportSpecifier' &&
        spec.local.name === local &&
        spec.imported.type === 'Identifier'
      ) {
        return { name: spec.imported.name, source: statement.source.value };
      }
    }
  }
}

function checkMatchers(program: Program, routes: Record<string, string[]>) {
  const matcher = properties(
    declaration(program, 'config'),
    'proxy config',
  ).get('matcher');
  const entries =
    matcher?.type === 'ArrayExpression' ? matcher.elements : [matcher];
  const paths = new Set<string>();
  for (const entry of entries) {
    if (entry?.type === 'StringLiteral') {
      paths.add(entry.value);
    } else if (entry?.type === 'ObjectExpression') {
      const rule = properties(entry, 'matcher');
      const source = rule.get('source');
      if (rule.size === 1 && source?.type === 'StringLiteral') {
        paths.add(source.value);
      }
    } else {
      throw new Error(
        'precompute: Use literal config.matcher entries in proxy.ts',
      );
    }
  }
  const missing = [...Object.keys(routes), guard].filter(
    (path) => !paths.has(path),
  );
  if (missing.length) {
    const lines = missing.map((path) => {
      const route = routes[path];
      const reason = route ? `app/${route.join('/')}` : 'direct code requests';
      return `  '${path}' (${reason})`;
    });
    throw new Error(
      'precompute: Add unconditional entries to proxy.ts config.matcher:\n' +
        lines.join('\n'),
    );
  }
}

function sdkCall(
  program: Program,
  node: Node | null | undefined,
  source: string,
  name: string,
) {
  if (node?.type === 'CallExpression' && node.callee.type === 'Identifier') {
    const binding = imported(program, node.callee.name);
    if (binding?.source === source && binding.name === name) {
      return node.arguments[0];
    }
  }
  throw new Error(`precompute: Expected ${name}(...) from ${source}`);
}

// Read only keys. Never load a provider or evaluate application code in next.config.
async function itemKeys(proxy: string, program: Program) {
  const entry =
    program.body.find((s) => s.type === 'ExportDefaultDeclaration')
      ?.declaration ?? declaration(program, 'proxy');
  let registry = sdkCall(
    program,
    entry,
    '@flags-sdk/precompute/next',
    'withPrecomputed',
  );
  if (registry?.type === 'Identifier') {
    const ref = imported(program, registry.name);
    if (ref) {
      if (!ref.source.startsWith('.') && !ref.source.startsWith('@/')) {
        throw new Error(
          'precompute: Use a local import for the precomputed registry',
        );
      }
      const base = resolve(dirname(proxy), ref.source.replace(/^@\//, './'));
      const file = ['', '.ts', '.tsx', '.js', '.jsx', '.mjs']
        .map((ext) => base + ext)
        .find((path) => statSync(path, { throwIfNoEntry: false })?.isFile());
      if (!file) {
        throw new Error(
          `precompute: Cannot find precomputed registry ${ref.source}`,
        );
      }
      program = await parseFile(file);
      registry = declaration(program, ref.name) ?? undefined;
    } else {
      registry = declaration(program, registry.name) ?? undefined;
    }
  }
  const groups = properties(
    sdkCall(program, registry, '@flags-sdk/precompute', 'definePrecomputed'),
    'precomputed groups',
  );
  return Object.fromEntries(
    [...groups].map(([name, items]) => [
      name,
      [...properties(items, name).keys()],
    ]),
  );
}

export async function precomputedRoutes(dir: string, config: NextConfig) {
  const root = existsSync(join(dir, 'app')) ? dir : join(dir, 'src');
  const app = join(root, 'app');
  if (!existsSync(app)) {
    return;
  }
  const extensions = config.pageExtensions ?? ['tsx', 'ts', 'jsx', 'js'];
  const routes = discover(app, extensions);
  if (!Object.keys(routes).length) {
    return;
  }
  if (
    config.output === 'export' ||
    config.skipProxyUrlNormalize ||
    config.skipMiddlewareUrlNormalize
  ) {
    throw new Error(
      'precompute: Precomputed pages require Proxy with URL normalization',
    );
  }
  const proxy = extensions
    .map((ext) => join(root, `proxy.${ext}`))
    .find(existsSync);
  if (!proxy) {
    throw new Error(
      'precompute: Add proxy.ts with withPrecomputed for [=group] pages',
    );
  }
  const program = await parseFile(proxy);
  checkMatchers(program, routes);
  const keys = await itemKeys(proxy, program);
  for (const template of Object.values(routes)) {
    const names = template
      .filter((p) => code.test(p))
      .map((p) => p.slice(2, -1));
    try {
      validateHierarchy(keys, names);
    } catch (error) {
      throw new Error(
        `precompute: ${relative(dir, app)}/${template.join('/')}: ${(error as Error).message}`,
      );
    }
  }
  return routes;
}
