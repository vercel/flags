---
'flags': minor
'@flags-sdk/next': minor
'@flags-sdk/sveltekit': minor
---

Client code can import flags files. In the browser, each flag of a flags file is a stub with only its `key`, e.g. for `useFlag(showBanner.key)` in a client component. The other data of a flag (`description`, `defaultValue`, `options`, `type`, its source and the name of the file) is private, and is not in the bundle of the browser, also not as a comment. The module of the browser imports nothing, so the code of the sources and of the SDK stays on the server. A call of a stub throws with a clear message. `compileFlagsFile` of `flags/tooling` has the new option `target: 'server' | 'browser'`; `withFlags` uses it for the `browser` condition of Turbopack, and the Vite plugin of SvelteKit for the code which is not for SSR. A source module of a flags file which client code imports must not import `server-only`, because the server rendering of client components loads it.
