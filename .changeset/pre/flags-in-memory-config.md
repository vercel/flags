---
'flags': minor
---

`TypedInMemoryProvider` takes the settings of the Flags SDK as its second argument, e.g. `new TypedInMemoryProvider<typeof codeFlags>({ … }, { config: { reportValue: false } })`, so a provider whose resolvers report the values themselves needs no subclass. The README now says what goes into the evaluation context (derived values, no credentials; side effects in the provider; separate sources for expensive values), and that the literal keys of the declaration files give each flag its own type: a parameter which accepts other flags uses `Flag<…>` or `AnyFlag`, which `flags` now exports.
