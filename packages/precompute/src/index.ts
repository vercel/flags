import {
  type Assignment,
  activeRules,
  type Constraint,
  compile,
  type Definitions,
  solve,
  type Variable,
  validate,
} from './constraints';
import { type Entry, prepare, type Value } from './item';

export { type Constraint, ConstraintViolationError } from './constraints';
export { type Item, item } from './item';

type Items = Record<string, Entry>;
type Values<I extends Items> = { [K in keyof I]: Value<I[K]> };
type Params<N extends string> = Record<`=${N}`, string>;
type Selected<D, P> = {
  [N in keyof D & string]: `=${N}` extends keyof P ? N : never;
}[keyof D & string];
type Merge<U> = (U extends unknown ? (value: U) => void : never) extends (
  value: infer V,
) => void
  ? V
  : never;

export const CODE_PREFIX = 'flg~';
const VERSION = `${CODE_PREFIX}1~`;

export class InvalidCodeError extends Error {
  constructor(group: string) {
    super(`Invalid precomputed code for "${group}"`);
  }
}

// Shared by the framework build check and runtime. Only groups on this path
// participate. The same key is fine in two disjoint branches.
export function validateHierarchy(
  groups: Record<string, readonly string[]>,
  names: readonly string[],
) {
  const owner = new Map<string, string>();
  const seen = new Set<string>();
  for (const name of names) {
    if (!Object.hasOwn(groups, name)) {
      throw new Error(`Missing precomputed group "${name}"`);
    }
    if (seen.has(name)) {
      throw new Error(`Repeated precomputed group "${name}"`);
    }
    seen.add(name);
    for (const key of groups[name]!) {
      if (owner.has(key)) {
        throw new Error(
          `Precomputed item "${key}" in "${name}" is already defined in "${owner.get(key)}"`,
        );
      }
      owner.set(key, name);
    }
  }
}

function encode(entries: Variable[], assignment: Assignment) {
  return (
    VERSION +
    entries.map((entry) => assignment.get(entry)!.toString(36)).join('-')
  );
}

function decode(
  name: string,
  entries: Variable[],
  code: unknown,
  assignment: Assignment,
  onInvalid?: () => never,
) {
  const indexes =
    typeof code === 'string' && code.startsWith(VERSION)
      ? code.slice(VERSION.length).split('-')
      : [];
  for (const [i, entry] of entries.entries()) {
    const index = Number.parseInt(indexes[i] ?? '', 36);
    if (
      indexes.length !== entries.length ||
      !Number.isSafeInteger(index) ||
      index < 0 ||
      index >= entry.options.length ||
      index.toString(36) !== indexes[i]
    ) {
      onInvalid?.();
      throw new InvalidCodeError(name);
    }
    assignment.set(entry, index);
  }
}

function values(entries: Variable[], assignment: Assignment) {
  return Object.fromEntries(
    entries.map((entry) => [entry.name, entry.options[assignment.get(entry)!]]),
  );
}

function selected(params: object) {
  return Object.keys(params)
    .filter((k) => k.startsWith('='))
    .map((k) => k.slice(1));
}

export interface Precomputed {
  resolve(
    names: readonly string[],
    request: Request,
  ): Promise<Record<string, string>>;
}

type StaticContext = { params?: object };

export function definePrecomputed<const D extends Definitions>(
  definitions: D,
  {
    constraints = [],
  }: { constraints?: readonly Constraint<NoInfer<D>>[] } = {},
) {
  const keys = Object.create(null) as Record<string, string[]>;
  const entries = Object.create(null) as Record<string, Variable[]>;
  for (const [name, items] of Object.entries(definitions)) {
    if (
      !/^\w+$/.test(name) ||
      ['read', 'resolve', 'staticParams'].includes(name)
    ) {
      throw new Error(`Invalid precomputed group name "${name}"`);
    }
    keys[name] = Object.keys(items);
    if (!keys[name].length) {
      throw new Error(`Empty precomputed group "${name}"`);
    }
    entries[name] = Object.entries(items).map(([key, def]) =>
      prepare(key, def),
    );
  }
  const rules = compile(entries, constraints);

  function inherited(params: object, names: string[], onInvalid?: () => never) {
    const assignment: Assignment = new Map();
    for (const name of names) {
      decode(
        name,
        entries[name]!,
        (params as Params<string>)[`=${name}`],
        assignment,
        onInvalid,
      );
    }
    return assignment;
  }

  function generate<N extends string>(
    names: readonly N[],
    params: object,
    filter?: (a: Assignment) => boolean,
  ) {
    const parents = selected(params);
    const path = [...parents, ...names];
    validateHierarchy(keys, path);
    const assignment = inherited(params, parents);
    const result: Params<N>[] = [];
    let feasible = false;
    solve(
      names.flatMap((name) => entries[name]!),
      activeRules(rules, path),
      assignment,
      () => {
        feasible = true;
        if (!filter || filter(assignment)) {
          result.push(
            Object.fromEntries(
              names.map((name) => [
                `=${name}`,
                encode(entries[name]!, assignment),
              ]),
            ) as Params<N>,
          );
        }
      },
    );
    if (!feasible) {
      const hint = parents.length
        ? ' Generate all groups together at the leaf with staticParams instead.'
        : '';
      throw new Error(
        `No valid precomputed assignment for ${path.join(' / ')}.${hint}`,
      );
    }
    return result;
  }

  function staticParams<
    const N extends readonly [keyof D & string, ...(keyof D & string)[]],
  >(names: N) {
    return async ({ params = {} }: StaticContext = {}) =>
      generate<N[number]>(names, params);
  }

  async function resolve(names: readonly string[], request: Request) {
    validateHierarchy(keys, names);
    const variables = names.flatMap((name) => entries[name]!);
    const indexes = await Promise.all(variables.map((v) => v.index(request)));
    const assignment: Assignment = new Map(
      variables.map((v, i) => [v, indexes[i]!]),
    );
    validate(rules, names, assignment);
    return Object.fromEntries(
      names.map((name) => [name, encode(entries[name]!, assignment)]),
    );
  }

  function checked(params: object, names: string[], onInvalid?: () => never) {
    validateHierarchy(keys, names);
    const assignment = inherited(params, names, onInvalid);
    validate(rules, names, assignment, onInvalid);
    return assignment;
  }

  function read<P extends object>(params: P, onInvalid?: () => never) {
    const names = selected(params);
    const assignment = checked(params, names, onInvalid);
    type SelectedValues = { [N in Selected<D, P>]: Values<D[N]> }[Selected<
      D,
      P
    >];
    return values(
      names.flatMap((name) => entries[name]!),
      assignment,
    ) as Merge<SelectedValues>;
  }

  function group<N extends keyof D & string>(name: N) {
    type Result = Values<D[N]>;
    function read(params: Params<N>, onInvalid?: () => never): Result {
      const names = selected(params);
      if (!names.includes(name)) {
        names.push(name);
      }
      return values(
        entries[name]!,
        checked(params, names, onInvalid),
      ) as Result;
    }
    function staticParams({
      filter,
    }: {
      filter?: (values: Result) => boolean;
    } = {}) {
      return async ({ params = {} }: StaticContext = {}) =>
        generate(
          [name],
          params,
          filter
            ? (a) => filter(values(entries[name]!, a) as Result)
            : undefined,
        );
    }
    return {
      read,
      staticParams,
      generateStaticParams: staticParams(),
      resolve: async (request: Request) =>
        (await resolve([name], request))[name]!,
    };
  }

  const groups = Object.fromEntries(
    Object.keys(definitions).map((name) => [name, group(name)]),
  ) as {
    [N in keyof D & string]: ReturnType<typeof group<N>>;
  };
  return Object.assign(groups, { read, resolve, staticParams });
}
