import { catalog } from '@flags-sdk/precompute-data';
import { notFound } from 'next/navigation.js';
import { code, indexes, type Params, readValues } from './catalog';

export { withPrecomputed } from './proxy';

/** The plugin adds one entry per [=name] through precompute-env.d.ts. */
// biome-ignore lint/suspicious/noEmptyInterface: TypeScript merges the generated interface with this one.
export interface PrecomputeGroups {}

// biome-ignore lint/suspicious/noEmptyInterface: The plugin supplies each segment's ancestor names.
export interface PrecomputeParents {}

/** All ancestor variants of a segment, excluding its own values. */
export type Parent<K extends keyof PrecomputeParents> = Selection<
  PrecomputeParents[K] & Name
>;

export type VariantOf<
  F extends (
    ...args: never[]
  ) => readonly object[] | Promise<readonly object[]>,
> = Awaited<ReturnType<F>>[number];

type Name = keyof PrecomputeGroups & string;
type NamesOf<P> = {
  [N in Name]: `=${N}` extends keyof P ? N : never;
}[Name];

// Intersect the groups, while keeping the variants within each group a union.
type Selection<K extends Name> = {
  [N in K]: (value: PrecomputeGroups[N]) => void;
}[K] extends (value: infer V) => void
  ? V
  : never;

/** Read the selected variants from the route parameters during rendering. */
export async function precomputed<P extends object>(
  params: P | Promise<P>,
): Promise<Selection<NamesOf<P>>> {
  const resolved = await params;
  if (!Object.keys(resolved).some((key) => key.startsWith('='))) {
    throw new Error(
      'precompute: Pass params from a route with a [=name] segment',
    );
  }
  const values = readValues(catalog, resolved as Params);
  if (!values) {
    notFound();
  }
  return values as Selection<NamesOf<P>>;
}

/** Choose which declared variants Next.js should generate at build time. */
export function staticParams<K extends Name>(
  name: K,
  options?: { filter?: (variant: PrecomputeGroups[K]) => boolean },
) {
  return function generateStaticParams({
    params = {},
  }: {
    params?: Params;
  } = {}): Array<Record<`=${K}`, string>> {
    if (!Object.hasOwn(catalog, name)) {
      throw new Error(`precompute: Unknown segment ${name}`);
    }
    const group = catalog[name]!;
    const paths: Array<Record<`=${K}`, string>> = [];
    for (const index of indexes(group, params)) {
      if (
        options?.filter &&
        !options.filter(JSON.parse(group.entries[index]!))
      ) {
        continue;
      }
      paths.push({ [`=${name}`]: code(index) } as Record<`=${K}`, string>);
    }
    return paths;
  };
}
