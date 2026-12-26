import type { Entry, prepare, Value } from './item';

export type Definitions = Record<string, Record<string, Entry>>;
type Some<T> = {
  [K in keyof T]: Required<Pick<T, K>> & Partial<Omit<T, K>>;
}[keyof T];
type Pattern<D extends Definitions> = Some<{
  [G in keyof D]: Some<{
    [K in keyof D[G]]: Value<D[G][K]>;
  }>;
}>;

export type Constraint<D extends Definitions> =
  | { forbid: Pattern<D>; when?: never; requires?: never; allowed?: never }
  | { when: Pattern<D>; requires: Pattern<D>; forbid?: never; allowed?: never }
  | {
      allowed: readonly [Pattern<D>, ...Pattern<D>[]];
      forbid?: never;
      when?: never;
      requires?: never;
    };

export type Variable = ReturnType<typeof prepare>;
export type Assignment = Map<Variable, number>;

export class ConstraintViolationError extends Error {
  constructor(index: number, groups: readonly string[]) {
    super(
      `Precomputed constraint ${index + 1} failed for ${groups.join(', ')}`,
    );
  }
}

type Rule = {
  index: number;
  groups: Set<string>;
  variables: Set<Variable>;
  possible: (assignment: Assignment) => boolean;
};

// Compile JSON values to the same indices used by the codec. Variable identity
// belongs to the item within a group, never to a flag or its provider.
export function compile(
  entries: Record<string, Variable[]>,
  constraints: readonly Constraint<Definitions>[],
): Rule[] {
  return constraints.map((constraint, index) => {
    const groups = new Set<string>();
    const variables = new Set<Variable>();
    function invalid(reason: string): never {
      throw new Error(`Invalid precomputed constraint ${index + 1}: ${reason}`);
    }
    function pattern(input: Pattern<Definitions>) {
      const row = new Map<Variable, number>();
      for (const [group, values] of Object.entries(input)) {
        if (!Object.hasOwn(entries, group)) {
          invalid(`unknown group "${group}"`);
        }
        groups.add(group);
        if (!values || !Object.keys(values).length) {
          invalid(`empty pattern for "${group}"`);
        }
        for (const [key, value] of Object.entries(values)) {
          const variable = entries[group]!.find((v) => v.name === key);
          if (!variable) {
            invalid(`unknown item "${group}.${key}"`);
          }
          const option = variable.indexOf(value);
          if (option === undefined) {
            invalid(`unknown option for "${group}.${key}"`);
          }
          variables.add(variable);
          row.set(variable, option);
        }
      }
      if (!row.size) {
        invalid('empty pattern');
      }
      return row;
    }

    const keys = Object.keys(constraint).sort().join(',');
    let possible: Rule['possible'];
    if (
      keys === 'allowed' &&
      Array.isArray(constraint.allowed) &&
      constraint.allowed.length
    ) {
      const rows = constraint.allowed.map(pattern);
      if (rows.some((row) => row.size !== variables.size)) {
        invalid('each allowed row must specify the same items');
      }
      possible = (assignment) =>
        rows.some((row) => compatible(row, assignment));
    } else if (keys === 'forbid' && constraint.forbid) {
      const row = pattern(constraint.forbid);
      possible = (assignment) => !matches(row, assignment);
    } else if (
      keys === 'requires,when' &&
      constraint.when &&
      constraint.requires
    ) {
      const condition = pattern(constraint.when);
      const required = pattern(constraint.requires);
      possible = (assignment) =>
        !matches(condition, assignment) || compatible(required, assignment);
    } else {
      invalid('use forbid, when with requires, or a nonempty allowed table');
    }
    return { index, groups, variables, possible };
  });
}

// A condition only holds once all its variables have known values.
function matches(row: Assignment, assignment: Assignment) {
  for (const [variable, index] of row) {
    if (assignment.get(variable) !== index) {
      return false;
    }
  }
  return true;
}

function compatible(row: Assignment, assignment: Assignment) {
  for (const [variable, index] of row) {
    if (assignment.has(variable) && assignment.get(variable) !== index) {
      return false;
    }
  }
  return true;
}

export function activeRules(rules: Rule[], names: readonly string[]) {
  return rules.filter((rule) =>
    Array.from(rule.groups).every((name) => names.includes(name)),
  );
}

export function validate(
  rules: Rule[],
  names: readonly string[],
  assignment: Assignment,
  onInvalid?: () => never,
) {
  for (const rule of activeRules(rules, names)) {
    if (!rule.possible(assignment)) {
      onInvalid?.();
      throw new ConstraintViolationError(rule.index, names);
    }
  }
}

// Forward checking: select the smallest remaining domain on each branch.
// The caller supplies fixed parent values, which are never reassigned.
export function solve(
  variables: Variable[],
  rules: Rule[],
  assignment: Assignment,
  emit: () => void,
) {
  const neighbors = new Map(
    variables.map((v) => [v, rules.filter((rule) => rule.variables.has(v))]),
  );
  function visit(depth: number) {
    if (depth === variables.length) {
      emit();
      return;
    }
    let next: Variable | undefined;
    let choices: number[] = [];
    for (const variable of variables) {
      if (assignment.has(variable)) {
        continue;
      }
      const candidates: number[] = [];
      for (const index of variable.options.keys()) {
        assignment.set(variable, index);
        if (
          neighbors.get(variable)!.every((rule) => rule.possible(assignment))
        ) {
          candidates.push(index);
        }
      }
      assignment.delete(variable);
      if (!candidates.length) {
        return;
      }
      if (!next || candidates.length < choices.length) {
        next = variable;
        choices = candidates;
      }
      if (!rules.length) {
        break;
      }
    }
    for (const index of choices) {
      assignment.set(next!, index);
      visit(depth + 1);
    }
    assignment.delete(next!);
  }
  if (rules.every((rule) => rule.possible(assignment))) {
    visit(0);
  }
}
