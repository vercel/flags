---
'flags': minor
---

Add `schema` for `json` flags, in flags files and in `flag()`: a subset of JSON Schema with `type`, `enum`, `const`, `items`, `properties`, `required`, `additionalProperties`, `anyOf` and `description`. The declaration file of a flags file types the flag from its schema, e.g. `readonly string[]` for `{ type: "array", items: { type: "string" } }`, or `"base" | "standard" | null` for `{ enum: ["base", "standard", null] }`. The SDK checks each value: a value of the provider or of `decide` which does not fit is a `TYPE_MISMATCH`, and the flag returns its `defaultValue`; an override which does not fit is ignored, with a warning. `defaultValue` and `options` must fit the schema. Another keyword, or a schema on a flag which is not `json`, is an error. `flags` exports the types `JsonSchema` and `JsonSchemaType`.
