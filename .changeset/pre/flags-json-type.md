---
'flags': minor
---

Replace the flag type `object` with `json`, for each JSON value: an object, an array, `null`, or a value of more than one type, e.g. `number | null`. The types now have the names of JSON, as in JSON Schema, so that they are the same in each language: `boolean`, `string`, `number` and `json`. A provider evaluates `json` flags with `resolveObjectEvaluation`; without a `defaultValue`, the provider gets `null`. An object or an array works with the OpenFeature SDKs of each language; `null` or a primitive as the value itself does not work in Python. The type `object` is an error, with the hint to use `json`. The declaration files of flags files type `json` flags as `Json`, which `flags` exports. In flags files, an option of a `json` flag needs `{ value: … }` only when its value is an object, e.g. `options: [null, 10, 20]`.
