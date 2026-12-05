/**
 * The type of the input of evaluate() for flags with different inputs. The
 * flags get one input object, so it must fit the input of each flag: the
 * intersection of their inputs.
 */
import { describe, expect, it } from 'vitest';
import { evaluate } from './evaluate';
import { flag } from './flag';
import type { Source } from './source';

// Only types: the checks do not run
declare const pages: Source<{ slug: string }, { slug: string }>;
// "No input, or an input with a locale"
declare const locales: Source<
  { locale: string },
  { locale: string } | undefined
>;
// "No input, or an input which can have a locale"
declare const optionalLocales: Source<
  { locale: string },
  { locale?: string } | undefined
>;
declare const plain: Source<{ id: string }>;

describe('the input of evaluate() for flags with different inputs', () => {
  it('needs the keys of a required input and of an optional input, which the flags get both', () => {
    const check = async () => {
      const page = flag({ key: 'page', source: pages });
      const locale = flag({ key: 'locale', source: locales });

      await evaluate([page, locale], { input: { slug: 's', locale: 'de' } });
      // The flag of locales would get { slug }, but its input is either
      // undefined or an object with a locale
      // @ts-expect-error the locale is missing
      await evaluate([page, locale], { input: { slug: 's' } });
      // Alone, the flag of locales needs no input
      await evaluate([locale]);
    };
    expect(check).toBeTypeOf('function');
  });

  it('needs only the required keys when the optional input has optional keys', () => {
    const check = async () => {
      const page = flag({ key: 'page', source: pages });
      const locale = flag({ key: 'locale', source: optionalLocales });

      await evaluate([page, locale], { input: { slug: 's' } });
      await evaluate([page, locale], { input: { slug: 's', locale: 'de' } });
      // @ts-expect-error the slug is still required
      await evaluate([page, locale], { input: { locale: 'de' } });
    };
    expect(check).toBeTypeOf('function');
  });

  it('needs no input for two optional inputs, or an input which fits both', () => {
    const check = async () => {
      const locale = flag({ key: 'locale', source: locales });
      const other = flag({ key: 'other', source: optionalLocales });

      await evaluate([locale, other]);
      await evaluate([locale, other], { input: { locale: 'de' } });
      // @ts-expect-error an input must fit the flag of locales
      await evaluate([locale, other], { input: {} });
    };
    expect(check).toBeTypeOf('function');
  });

  it('adds nothing for a flag without an input', () => {
    const check = async () => {
      const page = flag({ key: 'page', source: pages });
      const id = flag({ key: 'id', source: plain });

      await evaluate([page, id], { input: { slug: 's' } });
      // @ts-expect-error the slug is required
      await evaluate([page, id]);
    };
    expect(check).toBeTypeOf('function');
  });
});
