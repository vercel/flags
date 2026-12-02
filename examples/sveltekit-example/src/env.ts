import { defineEnvVars } from '@sveltejs/kit/env';

// SvelteKit 3 only gives the variables of `.env` to the app when they are
// declared here. `flags/sveltekit` reads them through `$env/static/private`
// and `$env/dynamic/private`, which use these declarations.
const optional = (value: string | undefined) => value;

export const variables = defineEnvVars({
  FLAGS_SECRET: { static: true, schema: optional },
  FLAGS_PRECOMPUTE_SECRET: { static: true, schema: optional },
  VERCEL_OIDC_TOKEN: { schema: optional },
});
