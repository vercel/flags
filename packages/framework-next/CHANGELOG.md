# @flags-sdk/next

## 0.1.0-standard.1

### Minor Changes

- [#653](https://github.com/vercel/flags/pull/653) [`13465b9`](https://github.com/vercel/flags/commit/13465b925bbdbf33014d41efc8819ed779eaf1fd) Thanks [@dferber90](https://github.com/dferber90)! - Add the manifest of the flags. With the route `export { GET } from '@flags-sdk/next/manifest'` in `app/.well-known/flags/manifest.json/route.ts`, `next dev` serves the manifest of all flags modules (`*.flags.ts`), and `next build` writes it into `.next/flags-manifest.json`. `next dev` and `next build` find the flags modules one time; in `next dev`, a watch without `node_modules` keeps their list up to date. `withFlags` returns a function of the phase. `withFlags` also accepts a `next` version other than the one of this package in its types.

### Patch Changes

- Updated dependencies [[`c3b56fd`](https://github.com/vercel/flags/commit/c3b56fd01e47719ac5ed99b52685751e0ba0f421), [`13465b9`](https://github.com/vercel/flags/commit/13465b925bbdbf33014d41efc8819ed779eaf1fd), [`af54755`](https://github.com/vercel/flags/commit/af547550da32650053c82f1f9a291ecdd0a36dc3)]:
  - flags@5.0.0-standard.1

## 0.1.0-standard.0

### Minor Changes

- [#639](https://github.com/vercel/flags/pull/639) [`81b4fdf`](https://github.com/vercel/flags/commit/81b4fdf75c26f8836a24844efe81e3412b296c15) Thanks [@dferber90](https://github.com/dferber90)! - The Next.js integration of the Flags SDK v5: `withFlags` of `@flags-sdk/next/plugin` connects `flags` to the request of the App Router (`headers()` and `cookies()`), and `createFlagsDiscoveryEndpoint` comes from `@flags-sdk/next`. A flag inside `"use cache"` fails with a clear error.

### Patch Changes

- Updated dependencies [[`81b4fdf`](https://github.com/vercel/flags/commit/81b4fdf75c26f8836a24844efe81e3412b296c15)]:
  - flags@5.0.0-standard.0
