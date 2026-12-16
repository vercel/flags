---
'flags': minor
---

Add `additionalOptions: false` for flags whose value is always one of their `options`, in flags files and in `flag()`, as `additionalProperties: false` in JSON Schema. The declaration file of a flags file types such a flag as the union of the values of its options, e.g. `"control" | "express"` instead of `string`. The SDK checks each value, so the type holds: a value of the provider, of `decide` or of a precomputed code which is not an option is a `TYPE_MISMATCH`, and the flag returns its `defaultValue`. An override which is not an option is ignored, with a warning. `options` must not be empty, and `defaultValue` must be one of them. Objects compare with their keys in any order, also for the warning about a `defaultValue` which is not an option. `FlagValue<typeof flag>` gives the type of the value of a flag.
