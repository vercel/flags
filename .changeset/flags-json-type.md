---
'flags': minor
---

Add the flag type `json` for each JSON value, e.g. `number | null` or an array. The types now have the names of JSON, as in JSON Schema, so that they are the same in each language: `boolean`, `string`, `number`, `object` and `json`. `object` is now only a JSON object: for `null` or an array, use `json`. A provider evaluates `json` flags with `resolveObjectEvaluation`; without a `defaultValue`, the provider gets `null`. The declaration files of flags files type `object` flags as `JsonObject` and `json` flags as `Json`, which `flags` exports. In flags files, an option of a `json` flag needs `{ value: … }` only when its value is an object, e.g. `options: [null, 10, 20]`.
