import { catalog } from '@flags-sdk/next-precompute-data';
import { notFound } from 'next/navigation.js';
import { code, decode } from './catalog';

export { withPrecomputed } from './proxy';

/** The plugin adds one entry per [=name] through precompute-env.d.ts. */
// biome-ignore lint/suspicious/noEmptyInterface: TypeScript merges the generated interface with this one.
export interface PrecomputeGroups {}

export type VariantOf<
  F extends () => readonly object[] | Promise<readonly object[]>,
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
  const values: Record<string, unknown>[] = [];
  for (const [key, value] of Object.entries(await params)) {
    if (!key.startsWith('=')) {
      continue;
    }
    const variant = decode(catalog, key.slice(1), value);
    if (!variant) {
      notFound();
    }
    values.push(variant);
  }
  if (!values.length) {
    throw new Error(
      'precompute: Pass params from a route with a [=name] segment',
    );
  }
  return Object.fromEntries(
    values.flatMap((value) => Object.entries(value)),
  ) as Selection<NamesOf<P>>;
}

/** Choose which declared variants Next.js should generate at build time. */
export function staticParams<K extends Name>(
  name: K,
  options?: { filter?: (variant: PrecomputeGroups[K]) => boolean },
) {
  return function generateStaticParams(): Array<Record<`=${K}`, string>> {
    if (!Object.hasOwn(catalog, name)) {
      throw new Error(`precompute: Unknown segment ${name}`);
    }
    return catalog[name]!.flatMap((entry, index) => {
      if (options?.filter && !options.filter(JSON.parse(entry))) {
        return [];
      }
      return [{ [`=${name}`]: code(index) } as Record<`=${K}`, string>];
    });
  };
}
