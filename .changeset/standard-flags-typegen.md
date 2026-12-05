---
'flags': minor
---

Add the command `flags typegen`. It writes the declaration file of each flags file (`shop.flags.d.ts`) and removes those whose flags file is gone, without a build. `flags typegen --check` writes nothing and fails if a declaration file is not up to date, e.g. in CI. `flags typegen --resolve` resolves the merge conflicts of declaration files: after a merge or a rebase stops, it writes each declaration file with a conflict again from its flags file, if the flags file has no conflict, and stages it. Projects commit the declaration files, so that the type check works in a new clone, in CI and for agents. The header of each declaration file names the command. `flags/tooling` exports `generateFlagsFileTypes` and `resolveFlagsFileTypeConflicts`.
