import { base64url } from 'jose';
import { runtime } from '../runtime';
import { isOnVercel, isVercelDevelopment, readEnv } from './vercel-platform';

// Binds the derived key to precompute, so that it is not the key of another
// feature which uses `VERCEL_PROJECT_KEY` or `VERCEL_DEPLOYMENT_KEY`. Part of
// the format: a change makes the codes of a deployment invalid.
const INFO = 'flags:precompute:v1';

// `flags-development-precompute-key` as base64url. It is public: it only
// makes precompute work in local development after `vercel env pull`.
const PUBLIC_SECRET = 'ZmxhZ3MtZGV2ZWxvcG1lbnQtcHJlY29tcHV0ZS1rZXk';

let hasWarned = false;

let cache: { key: string; secret: Promise<string> } | undefined;

/**
 * The secret of precompute which Vercel provides: a key derived from
 * `VERCEL_PROJECT_KEY` when Vercel provides it for the project, or else from
 * `VERCEL_DEPLOYMENT_KEY`. Vercel sets both for the build and for the runtime
 * of a deployment. Returns `undefined` when both are missing.
 *
 * The project key is the same in every deployment of a project. A code is
 * then valid in every deployment of the project, so build output which embeds
 * codes is the same across deployments, and a restored build cache stays
 * valid. The deployment key is random for each deployment. A code is then
 * valid in that deployment only, which is enough because the build and the
 * middleware create it, and the pages of the same deployment read it.
 *
 * @internal
 */
export function vercelPrecomputeSecret(): Promise<string | undefined> {
  const key = readEnv('VERCEL_PROJECT_KEY') || readEnv('VERCEL_DEPLOYMENT_KEY');
  if (!key) return Promise.resolve(undefined);
  if (cache?.key !== key) {
    cache = { key, secret: derive(key) };
  }
  return cache.secret;
}

/**
 * HKDF with SHA-256 from Web Crypto, so that it works in the Edge runtime.
 * The key is used as bytes of text: its encoding is not checked,
 * because a user can set their own value.
 */
async function derive(key: string): Promise<string> {
  const encoder = new TextEncoder();
  const material = await crypto.subtle.importKey(
    'raw',
    encoder.encode(key),
    'HKDF',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    {
      name: 'HKDF',
      hash: 'SHA-256',
      salt: new Uint8Array(32),
      info: encoder.encode(INFO),
    },
    material,
    256,
  );
  return base64url.encode(new Uint8Array(bits));
}

/**
 * The secret of precompute. The first of these which is set:
 *
 * 1. `secret`, which the caller passed
 * 2. `FLAGS_SECRET`
 * 3. `FLAGS_PRECOMPUTE_SECRET`
 * 4. the secret which Vercel provides, see `vercelPrecomputeSecret`
 * 5. a fixed, public secret, in the local development of a Vercel project
 *
 * `FLAGS_SECRET` is before `FLAGS_PRECOMPUTE_SECRET`, so that an app which
 * has it keeps its codes. A secret of the user is before the secret of
 * Vercel, so that the build and the runtime agree when only one of them has
 * the project or deployment key (e.g. a build with `vercel build`). Throws
 * `message` when there is none.
 *
 * The public secret is for local development and local production builds
 * (e.g. `next build && next start`), which have no key of Vercel. It needs
 * the `VERCEL_OIDC_TOKEN` of `vercel env pull` for the environment
 * `development`, so that a custom host without a secret throws, like before.
 * On Vercel it is never used: a build with `vercel build` throws, because the
 * deployment would sign with another key. When `NODE_ENV` is not
 * `development` it warns one time, because anyone can create a code with it.
 *
 * @internal
 */
export async function precomputeSecretOrThrow(
  secret: string | undefined,
  message: string,
): Promise<string> {
  // A secret of the user always wins, so build and runtime agree
  const userSecret =
    secret ||
    runtime.precomputeSecret ||
    readEnv('FLAGS_SECRET') ||
    readEnv('FLAGS_PRECOMPUTE_SECRET');
  if (userSecret) return userSecret;

  // On Vercel: the key of the project or deployment, same for build and runtime
  const vercelSecret = await vercelPrecomputeSecret();
  if (vercelSecret) return vercelSecret;

  // On Vercel without a key, e.g. `vercel build` or no system variables
  if (isOnVercel()) throw new Error(message);

  // Not local development of a Vercel project, e.g. a custom host
  if (!isVercelDevelopment()) {
    throw new Error(
      'flags: precompute has no secret. Run `vercel env pull` for local development, or set FLAGS_PRECOMPUTE_SECRET.',
    );
  }

  // Local development after `vercel env pull`: the public secret
  if (!hasWarned && readEnv('NODE_ENV') !== 'development') {
    hasWarned = true;
    console.warn(
      'flags: precompute uses a public secret for local development, because there is no FLAGS_SECRET. Anyone can create a code with it: do not host this build outside of Vercel.',
    );
  }
  return PUBLIC_SECRET;
}
