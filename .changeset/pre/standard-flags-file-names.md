---
'flags': patch
---

Flags files: a flag can have the name `flag`, `source_0` or `FlagOfSource`. Before, the compiled module and the declaration file used these names for their imports, and did not compile. A flag named `eval` or `arguments` is now an error in the flags file, because a module can not declare these names.
