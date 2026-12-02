# @flags-sdk/sveltekit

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
