---
'flags': minor
---

Add `TypedInMemoryProvider`, an OpenFeature provider whose resolvers in code decide the flags of a flags file. Flags which code decides can now be declared in a flags file too, so that the flags files list all flags of an application: `new TypedInMemoryProvider<typeof codeFlags>({ 'qa-tester': (context) => … })` in the source module of the flags file. TypeScript requires a resolver for each flag, by its key, checks the type of each value, and types the evaluation context of each resolver. A resolver is a value, or a function of the evaluation context, also async. A flag without a resolver is `FLAG_NOT_FOUND`, and an error of a resolver is `GENERAL`, so the flag returns its `defaultValue`. The declaration files of flags files now give the key of each flag as a literal type: `FlagOfSource` has a third, optional type parameter for it. Run `npx flags typegen` to update the declaration files.
