import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Node, Program } from '@babel/types';
import type { NextConfig } from 'next';
import type { Routes } from './catalog';

const code = /^\[=(\w+)\]$/;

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
            if (decodeURIComponent(part).startsWith('flg~')) {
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

export function discover(app: string, extensions: string[]) {
  const routes: Routes = Object.create(null);
  const files = new Map<string, { file: string; parents: string[] }>();
  const ordinary = new Set<string>();
  function visit(dir: string, parts: string[]) {
    const entries = readdirSync(dir, { withFileTypes: true });
    const name = code.exec(parts.at(-1) ?? '')?.[1];
    if (name) {
      if (files.has(name)) {
        throw new Error(`precompute: Use a unique segment name for [=${name}]`);
      }
      const modules = entries.filter(
        (e) => e.isFile() && /^precompute\.(ts|js)$/.test(e.name),
      );
      if (modules.length !== 1) {
        throw new Error(
          `precompute: Add one precompute.ts or precompute.js to app/${parts.join('/')}`,
        );
      }
      const parents = parts
        .slice(0, -1)
        .filter((part) => code.test(part))
        .map((part) => part.slice(2, -1));
      files.set(name, { file: join(dir, modules[0]!.name), parents });
    }
    // Register ancestors before any segment that depends on them.
    for (const entry of entries) {
      if (
        entry.isDirectory() &&
        !entry.name.startsWith('_') &&
        !entry.name.startsWith('.')
      ) {
        visit(join(dir, entry.name), [...parts, entry.name]);
      }
    }
    if (
      !extensions.some((ext) => entries.some((e) => e.name === `page.${ext}`))
    ) {
      return;
    }
    const template = parts.filter((p) => !/^\([^)]+\)$/.test(p));
    if (!template.some((p) => p.startsWith('[='))) {
      ordinary.add(`/${template.join('/')}`);
      return;
    }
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
  for (const path of Object.keys(routes)) {
    if (ordinary.has(path)) {
      throw new Error(
        `precompute: ${path} also has an ordinary page. Move it into the [=name] segment.`,
      );
    }
  }
  return { routes, files };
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

export async function checkProxy(
  root: string,
  extensions: string[],
  routes: Routes,
) {
  const proxy = extensions
    .map((ext) => join(root, `proxy.${ext}`))
    .find(existsSync);
  if (!proxy) {
    throw new Error('precompute: Add proxy.ts with withPrecomputed()');
  }
  const program = await parseFile(proxy);
  const entry =
    program.body.find((s) => s.type === 'ExportDefaultDeclaration')
      ?.declaration ?? declaration(program, 'proxy');
  const binding =
    entry?.type === 'CallExpression' && entry.callee.type === 'Identifier'
      ? imported(program, entry.callee.name)
      : undefined;
  if (
    binding?.name !== 'withPrecomputed' ||
    binding.source !== '@flags-sdk/precompute'
  ) {
    throw new Error(
      'precompute: Export withPrecomputed(...) from @flags-sdk/precompute directly in proxy.ts',
    );
  }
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
  // Match the internal route shape too. A literal code prefix would miss
  // percent-encoded paths that Next.js decodes into the same page params.
  const required = new Set(Object.keys(routes));
  for (const template of Object.values(routes)) {
    required.add(
      '/' +
        template
          .map((part) => (code.test(part) ? `:${part.slice(2, -1)}` : part))
          .join('/'),
    );
  }
  const missing = [...required].filter((path) => !paths.has(path));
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
