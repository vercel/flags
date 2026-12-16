/**
 * The check of a flag with `additionalOptions: false`: its value is always
 * one of its options. A value of a provider, of `decide` or of an override which is
 * not an option is a type mismatch, so the type of the flag (the union of
 * its options) is never wrong.
 */
import { jsonEqual } from './json-equal';

/** Whether a value is the value of one of the options */
export function isOption(
  options: readonly { readonly value: unknown }[],
  value: unknown,
): boolean {
  return options.some((option) => jsonEqual(option.value, value));
}

/**
 * The check of the values of a flag: `undefined` for a value which is one
 * of the options, else the message of the problem.
 */
export function optionsCheck(
  key: string,
  options: readonly { readonly value: unknown }[],
): (value: unknown) => string | undefined {
  return (value) => {
    if (isOption(options, value)) {
      return undefined;
    }
    return `The flag "${key}" has additionalOptions: false, but ${JSON.stringify(value)} is not one of its options.`;
  };
}
