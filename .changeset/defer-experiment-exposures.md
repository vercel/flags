---
"flags": minor
"@vercel/flags-core": minor
---

Use `providerOptions` on a TypeScript flag to pass settings to its provider. With the updated VercelProvider, set `providerOptions: { experimental_exposureLogging: false }` to report exposure separately when a user sees the treatment. This also suppresses automatic exposure reports for Toolbar overrides.
