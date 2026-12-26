# @flags-sdk/sveltekit

## 0.1.0-standard.12

### Patch Changes

- Updated dependencies [[`6d6f7a7`](https://github.com/vercel/flags/commit/6d6f7a7b8d39735659d8b713220906f5b9564f49)]:
  - flags@5.0.0-standard.12

## 0.1.0-standard.11

### Minor Changes

- [#795](https://github.com/vercel/flags/pull/795) [`0c728a4`](https://github.com/vercel/flags/commit/0c728a42a83f4721b46a07eb5307d43836a9e69d) Thanks [@dferber90](https://github.com/dferber90)! - TypeScript 7.1 can now check imports from `.flags` files without generated `.flags.d.ts` files.
  
  To enable the mapper, add `contentMappers` at the top level of `tsconfig.json`, outside `compilerOptions`:
  
  ```json
  {
    "contentMappers": [{ "package": "flags", "extensions": [".flags"] }]
  }
  ```
  
  Run `tsc --noEmit --runExternalCode`. Add `--runExternalCode` to the `tsc` commands you use locally and in CI. This option lets TypeScript run the mapper.
  
  The framework plugins still generate declarations by default. If your editor and all build checks support the mapper, keep the runtime plugin and disable declaration generation:
  
  - Next.js: `withFlags(config, { declarations: false })`
  - SvelteKit: `flags({ declarations: false })`
  
  Then delete the generated `.flags.d.ts` files and remove any separate `flags typegen` step.

### Patch Changes

- Updated dependencies [[`3cfffd4`](https://github.com/vercel/flags/commit/3cfffd41a6c1937032310cbd01d5af6eb9362b00), [`0c728a4`](https://github.com/vercel/flags/commit/0c728a42a83f4721b46a07eb5307d43836a9e69d)]:
  - flags@5.0.0-standard.11

## 0.1.0-standard.10

### Patch Changes

- Updated dependencies [[`dac0795`](https://github.com/vercel/flags/commit/dac079594ed043c76e67c40ebc96bb105c6e9183), [`bf5a6ec`](https://github.com/vercel/flags/commit/bf5a6ece938d7d14d90265ab1d34a4f06c0a5354), [`dac0795`](https://github.com/vercel/flags/commit/dac079594ed043c76e67c40ebc96bb105c6e9183), [`dac0795`](https://github.com/vercel/flags/commit/dac079594ed043c76e67c40ebc96bb105c6e9183), [`6a2e5d2`](https://github.com/vercel/flags/commit/6a2e5d2b406381485c266ef4344ec4d9540b6c2d)]:
  - flags@5.0.0-standard.10

## 0.1.0-standard.9

### Patch Changes

- Updated dependencies [[`e27cc65`](https://github.com/vercel/flags/commit/e27cc651cca10a4086c40f767d06a6d2fb27f4e3)]:
  - flags@5.0.0-standard.9

## 0.1.0-standard.8

### Patch Changes

- Updated dependencies [[`532a2d5`](https://github.com/vercel/flags/commit/532a2d5a51c129d2296cd06230dd009619ffb809), [`3f471ea`](https://github.com/vercel/flags/commit/3f471ea8c9155f5db2f4e94400aad93fcf669f8f), [`44b2ea5`](https://github.com/vercel/flags/commit/44b2ea50aba8f2dc3a3981352354a4b23492b587), [`00f4b4c`](https://github.com/vercel/flags/commit/00f4b4c9637ea577229e8d38bce7689bb53e8676), [`0437b89`](https://github.com/vercel/flags/commit/0437b8959bfdc9ed010dc0134b43e66eb73410a8), [`ed1443f`](https://github.com/vercel/flags/commit/ed1443f4519a20cdee5fe9cd3ef1b5f66b7e4efd), [`51b5b74`](https://github.com/vercel/flags/commit/51b5b74765b1dbddd385bf816609ef3aef750a6a), [`d826dfd`](https://github.com/vercel/flags/commit/d826dfd8e02673caebd97861f5f8526edd148206)]:
  - flags@5.0.0-standard.8

## 0.1.0-standard.7

### Patch Changes

- Updated dependencies [[`dd0be12`](https://github.com/vercel/flags/commit/dd0be1247f7dbb054e07e70107bc5871c1d8c4c5)]:
  - flags@5.0.0-standard.7

## 0.1.0-standard.6

### Patch Changes

- Updated dependencies [[`b239270`](https://github.com/vercel/flags/commit/b23927078616026e17b628c1f7716bad0fea9a0f)]:
  - flags@5.0.0-standard.6

## 0.1.0-standard.5

### Minor Changes

- [#721](https://github.com/vercel/flags/pull/721) [`3494e6a`](https://github.com/vercel/flags/commit/3494e6a3e81ccc1b33e9243dc86b2ad72ebf7bc3) Thanks [@dferber90](https://github.com/dferber90)! - Client code can import flags files. In the browser, each flag of a flags file is a stub with only its `key`, e.g. for `useFlag(showBanner.key)` in a client component. The key is the only data of a flag which goes into the bundle of the browser: all other data of the flag, and the name of the file, is private and stays on the server, also as comments. The module of the browser imports nothing, so the code of the sources and of the SDK stays on the server. A call of a stub throws with a clear message. `compileFlagsFile` of `flags/tooling` has the new option `target: 'server' | 'browser'`; `withFlags` uses it for the `browser` condition of Turbopack, and the Vite plugin of SvelteKit for the code which is not for SSR. A source module of a flags file which client code imports must not import `server-only`, because the server rendering of client components loads it.

### Patch Changes

- Updated dependencies [[`f9afba7`](https://github.com/vercel/flags/commit/f9afba76609adea35535a5c2bcee420f2adf567c), [`3494e6a`](https://github.com/vercel/flags/commit/3494e6a3e81ccc1b33e9243dc86b2ad72ebf7bc3), [`8cff3bd`](https://github.com/vercel/flags/commit/8cff3bd59f167bfaf79191eb3390c30462d911f4), [`1c2c687`](https://github.com/vercel/flags/commit/1c2c687a6d03e43df5011df958658b5fe7cb61d9), [`14d1250`](https://github.com/vercel/flags/commit/14d12507cca8965fb72de6f2759fdde080a97dc9), [`301c9e0`](https://github.com/vercel/flags/commit/301c9e0418e7b8b5a6fab2c7e1908811e7c399d0)]:
  - flags@5.0.0-standard.5

## 0.1.0-standard.4

### Patch Changes

- Updated dependencies [[`e55f092`](https://github.com/vercel/flags/commit/e55f0927b45a1ffc96697f9166c068c31f356de7)]:
  - flags@5.0.0-standard.4

## 0.1.0-standard.3

### Minor Changes

- [#696](https://github.com/vercel/flags/pull/696) [`7a6c172`](https://github.com/vercel/flags/commit/7a6c172d2a0c3bd2c31bcffd860ba9c6c5748a4c) Thanks [@dferber90](https://github.com/dferber90)! - Add `getManifest()` to `flags/manifest`. It gives the manifest of the flags to server code, e.g. to a page which shows the flags for debugging, in each framework. It imports the flags modules, the flags files and the source modules, and evaluates no flag. The build plugin of the framework gives the list of the modules through the new replaceable module `flags/modules`, as it does for `flags/framework`: `withFlags` points it to `@flags-sdk/next/modules`, which its loader fills, and `flags()` of SvelteKit to its virtual module `virtual:flags-sdk/modules`, which follows the files in `vite dev`. Without a plugin, `getManifest()` throws. `getManifest` and `loadManifest` of `@flags-sdk/next/manifest` are deprecated names of it.

### Patch Changes

- Updated dependencies [[`71f490a`](https://github.com/vercel/flags/commit/71f490acca04b71e54ec9b7e592618b82f2a996a), [`7a6c172`](https://github.com/vercel/flags/commit/7a6c172d2a0c3bd2c31bcffd860ba9c6c5748a4c), [`ea82000`](https://github.com/vercel/flags/commit/ea820001a11125ab372b3cf694151fd05e11d20e), [`71f490a`](https://github.com/vercel/flags/commit/71f490acca04b71e54ec9b7e592618b82f2a996a)]:
  - flags@5.0.0-standard.3

## 0.1.0-standard.2

### Minor Changes

- [#690](https://github.com/vercel/flags/pull/690) [`fcceb8e`](https://github.com/vercel/flags/commit/fcceb8e07885cd227e1e79934ab6f70846196b11) Thanks [@dferber90](https://github.com/dferber90)! - Add flags files. A file `*.flags` declares flags as data: `source <name>` names the source module `flags/sources/<name>.ts`, and `flag <name> { … }` declares a flag with a JSON5 body (`key`, `source`, `description`, `type`, `defaultValue`, `options`). A flag without `type` is a boolean flag: the type is never inferred from `defaultValue` or `options`. `withFlags` compiles flags files with a Turbopack loader, and the Vite plugin of SvelteKit with a transform, into modules with `flag()`. The plugins write a declaration file next to each flags file (`shop.flags.d.ts`), with the value type and the input of the source of each flag (`FlagOfSource`). An error in a flags file fails the build with its line and column. The manifest has the flags of the flags files. `flags/tooling` exports `compileFlagsFile`, `parseFlagsFile` and the functions for the declaration files. `flag()` takes an optional `type`, which the manifest uses before it infers the type.

- [#689](https://github.com/vercel/flags/pull/689) [`f36fe2f`](https://github.com/vercel/flags/commit/f36fe2f2f6b73da9680d2f35fce08f66076c9c97) Thanks [@dferber90](https://github.com/dferber90)! - Add source modules. A file `flags/sources/<name>.ts`, in the directory of the application or in `src`, is a source: it exports `adapter` and, if necessary, `getEvaluationContext`. A flag imports the module and gets it as its source: `import * as shop from './flags/sources/shop'` and `flag({ key, source: shop })`. The types of the evaluation context and of the input come from the module. The plugins of Next.js and SvelteKit find the source modules with the flags modules, and the manifest lists the sources by the names of their files, e.g. `"sources": { "shop": { "module": "flags/sources/shop.ts" } }`, and gives each flag the name of its source. Two source modules with the same name fail the build, and a source module with other exports fails the manifest. `defineSource()` still creates a source in code, without a name in the manifest.

### Patch Changes

- [#700](https://github.com/vercel/flags/pull/700) [`14bbb46`](https://github.com/vercel/flags/commit/14bbb46fb1ee358d35cf34d14519bd84960807aa) Thanks [@dferber90](https://github.com/dferber90)! - `createHandle({ secret })` of SvelteKit checks the override cookies of a request with its `secret` again, before `FLAGS_SECRET`. Since the one runtime of v5, the overrides were read with `FLAGS_SECRET` only, so a cookie for that key was accepted although the hook has another secret. `runtime.onInvoke(request, next, { secret })` gives a request its secret for the overrides, in its own state of the request: no value, evaluation context or override which the request accepted with another key is used. `getOverrides(cookie, secret)` takes the secret before `FLAGS_SECRET`, and `getEvaluatedFlagValues(request, { secret })` reads the values of that state.
- Updated dependencies [[`9bf062b`](https://github.com/vercel/flags/commit/9bf062b8d42a4b02dffd2a8335ecb6cf15f2fc59), [`616a4ab`](https://github.com/vercel/flags/commit/616a4ab19970a7c0949c1ce7b7b4cef1f045608a), [`c8dea80`](https://github.com/vercel/flags/commit/c8dea805243ac76e3edd089c2a2d663c61c35b4e), [`fcceb8e`](https://github.com/vercel/flags/commit/fcceb8e07885cd227e1e79934ab6f70846196b11), [`c13512b`](https://github.com/vercel/flags/commit/c13512bf3842e2125e9a39faab232c7d6f3e6d33), [`7fabc08`](https://github.com/vercel/flags/commit/7fabc08dbceef073191bac88364aff8948d9a111), [`f36fe2f`](https://github.com/vercel/flags/commit/f36fe2f2f6b73da9680d2f35fce08f66076c9c97), [`91441d3`](https://github.com/vercel/flags/commit/91441d31ee0d451814a7f19f3f6ef7b135ce7447), [`14bbb46`](https://github.com/vercel/flags/commit/14bbb46fb1ee358d35cf34d14519bd84960807aa)]:
  - flags@5.0.0-standard.2

## 0.1.0-standard.1

### Minor Changes

- [#653](https://github.com/vercel/flags/pull/653) [`13465b9`](https://github.com/vercel/flags/commit/13465b925bbdbf33014d41efc8819ed779eaf1fd) Thanks [@dferber90](https://github.com/dferber90)! - Add the manifest of the flags. `flags()` serves the manifest of all flags modules (`*.flags.ts`) at `/.well-known/flags/manifest.json` in `vite dev`, and `vite build` writes it into `.svelte-kit/output/server/flags-manifest.json`.

- [#654](https://github.com/vercel/flags/pull/654) [`af54755`](https://github.com/vercel/flags/commit/af547550da32650053c82f1f9a291ecdd0a36dc3) Thanks [@dferber90](https://github.com/dferber90)! - `createHandle` gives the request of the hook to the runtime of the SDK (`runtime.onInvoke`), so that a flag does not need `getRequestEvent()` while the hook handles the request.

### Patch Changes

- Updated dependencies [[`c3b56fd`](https://github.com/vercel/flags/commit/c3b56fd01e47719ac5ed99b52685751e0ba0f421), [`13465b9`](https://github.com/vercel/flags/commit/13465b925bbdbf33014d41efc8819ed779eaf1fd), [`af54755`](https://github.com/vercel/flags/commit/af547550da32650053c82f1f9a291ecdd0a36dc3)]:
  - flags@5.0.0-standard.1

## 0.1.0-standard.0

### Minor Changes

- [#639](https://github.com/vercel/flags/pull/639) [`81b4fdf`](https://github.com/vercel/flags/commit/81b4fdf75c26f8836a24844efe81e3412b296c15) Thanks [@dferber90](https://github.com/dferber90)! - The SvelteKit integration of the Flags SDK v5: `flags()` of `@flags-sdk/sveltekit/vite` connects `flags` to the request of SvelteKit (`getRequestEvent()`). `createHandle` adds the values of the evaluated flags to the page and the endpoint `/.well-known/vercel/flags`, and `createFlagsDiscoveryEndpoint` creates the endpoint as a route.

### Patch Changes

- Updated dependencies [[`81b4fdf`](https://github.com/vercel/flags/commit/81b4fdf75c26f8836a24844efe81e3412b296c15)]:
  - flags@5.0.0-standard.0
