import { getVercelOidcToken } from '@vercel/oidc';
import {
  isValidProjectId,
  parseSdkKeyFromFlagsConnectionString,
} from '../utils/sdk-keys';

export type BundledDefinitionsLookup =
  | { type: 'sdk-key'; sdkKey: string }
  | {
      type: 'project-id';
      projectId: string;
      /**
       * Unknown when neither `VERCEL_ENV` nor the OIDC token names it. The
       * bundle is then read by project id alone, as older versions did.
       */
      environment: string | undefined;
    };

/**
 * Names the project whose flags are read when it is not the project the OIDC
 * token belongs to. Only sent together with an OIDC token.
 */
export const SOURCE_PROJECT_HEADER = 'X-Vercel-Flags-Project-Id';

export interface Auth {
  sdkKey?: string;
  /** Set when reading another project's flags with this deployment's OIDC token. */
  sourceProjectId?: string;
  resolveToken(): Promise<string>;
  resolveBundledDefinitionsLookup(): Promise<BundledDefinitionsLookup>;
  /** Returns the lookup when it is known without resolving a token. */
  getStaticBundledDefinitionsLookup(): BundledDefinitionsLookup | undefined;
}

export function authHeaders(
  token: string,
  sourceProjectId?: string,
): Record<string, string> {
  return {
    Authorization: `Bearer ${token}`,
    ...(sourceProjectId ? { [SOURCE_PROJECT_HEADER]: sourceProjectId } : null),
  };
}

export function unauthorizedMessage(sourceProjectId?: string): string {
  if (!sourceProjectId) {
    return 'unauthorized (401)';
  }
  return `unauthorized (401): this deployment is not allowed to read the flags of project "${sourceProjectId}". Check that the project is connected. See https://vercel.com/docs/flags/vercel-flags/project-connections`;
}

const oidcTokenMessage = [
  '@vercel/flags-core: Failed to get OIDC token.',
  'Are you running in a Vercel Environment where OIDC tokens are available?',
  'Did you mean to use an SDK Key instead? Use the environment variable FLAGS or pass it directly to the client.',
].join(' ');

/**
 * `@vercel/oidc` refreshes a missing or expired token over the network, so it
 * can also fail transiently. It flattens every failure into one message, and
 * these parts mean there are no credentials at all: the project is not linked,
 * the CLI is not logged in, or (on the edge) the token header is missing.
 */
const missingCredentials =
  /`vc link|vercel login|^The 'x-vercel-oidc-token' header is missing from the request\.$/;

/** No OIDC credentials are available, so requests cannot authenticate. */
export class OidcTokenError extends Error {
  constructor(cause: unknown) {
    super(oidcTokenMessage, { cause });
    this.name = 'OidcTokenError';
  }
}

async function getOidcToken(): Promise<string> {
  try {
    return await getVercelOidcToken();
  } catch (error) {
    if (error instanceof Error && missingCredentials.test(error.message)) {
      throw new OidcTokenError(error);
    }
    // Refreshing the token failed, which a retry can fix.
    throw new Error(oidcTokenMessage, { cause: error });
  }
}

type OidcTokenPayload = { project_id?: unknown; environment?: unknown };

/** Decodes the claims of an OIDC token, so each caller parses it only once. */
export function parseOidcTokenPayload(oidcToken: string): OidcTokenPayload {
  const tokenParts = oidcToken.split('.');
  if (tokenParts.length !== 3 || !tokenParts[1]) {
    throw new Error('@vercel/flags-core: Invalid OIDC token');
  }

  return JSON.parse(Buffer.from(tokenParts[1], 'base64url').toString('utf8'));
}

function getProjectId(payload: OidcTokenPayload): string {
  if (typeof payload.project_id !== 'string' || !payload.project_id) {
    throw new Error(
      '@vercel/flags-core: Missing project_id claim in OIDC token',
    );
  }

  return payload.project_id;
}

const KNOWN_ENVIRONMENTS = ['production', 'preview', 'development'];

/** Whether the value is one of the environments the flags service reports. */
function isKnownEnvironment(value: unknown): value is string {
  return typeof value === 'string' && KNOWN_ENVIRONMENTS.includes(value);
}

/**
 * Reads the `environment` claim of OIDC token claims, normalized like the flags
 * service does: anything other than production, preview or development
 * (for example a custom environment) is `preview`. Returns undefined for a
 * token without the claim.
 */
export function getEnvironment(payload: OidcTokenPayload): string | undefined {
  if (typeof payload.environment !== 'string' || !payload.environment) {
    return undefined;
  }

  return isKnownEnvironment(payload.environment)
    ? payload.environment
    : 'preview';
}

export interface AuthenticationOptions {
  /**
   * Reads the flags of another project in the same team with this
   * deployment's OIDC token. Requires a connection on that project.
   */
  projectId?: string;
}

export class Authentication implements Auth {
  public readonly sdkKey?: string;
  public readonly sourceProjectId?: string;

  constructor(
    sdkKeyOrConnectionString: string | undefined,
    options: AuthenticationOptions = {},
  ) {
    if (options.projectId !== undefined) {
      if (
        typeof options.projectId !== 'string' ||
        !isValidProjectId(options.projectId)
      ) {
        throw new Error(
          `@vercel/flags-core: Invalid projectId "${options.projectId}". Expected a project id like "prj_…" (letters, digits and underscores, up to 64 characters)`,
        );
      }
      if (sdkKeyOrConnectionString !== undefined) {
        throw new Error(
          '@vercel/flags-core: projectId cannot be combined with an SDK key. Connected projects are read with the OIDC token of this deployment.',
        );
      }
      this.sourceProjectId = options.projectId;
      return;
    }

    // validate sdk key format
    if (sdkKeyOrConnectionString !== undefined) {
      if (typeof sdkKeyOrConnectionString !== 'string') {
        throw new Error(
          `@vercel/flags-core: Invalid sdkKey. Expected string, got ${typeof sdkKeyOrConnectionString}`,
        );
      }

      // Parse connection string if needed (e.g., "flags:edgeConfigId=...&sdkKey=vf_xxx")
      const parsed = parseSdkKeyFromFlagsConnectionString(
        sdkKeyOrConnectionString,
      );
      if (!parsed) {
        throw new Error('@vercel/flags-core: Missing sdkKey');
      }

      this.sdkKey = parsed;
    }
  }

  public async resolveToken() {
    if (this.sdkKey) {
      return this.sdkKey;
    }

    return await getOidcToken();
  }

  public getStaticBundledDefinitionsLookup():
    | BundledDefinitionsLookup
    | undefined {
    if (this.sdkKey) {
      return { type: 'sdk-key', sdkKey: this.sdkKey };
    }

    // Without a known VERCEL_ENV the environment is only in the OIDC token.
    const environment = process.env.VERCEL_ENV;
    if (!isKnownEnvironment(environment)) {
      return undefined;
    }

    if (this.sourceProjectId) {
      return {
        type: 'project-id',
        projectId: this.sourceProjectId,
        environment,
      };
    }

    // The OIDC token belongs to the deployment's own project.
    const projectId = process.env.VERCEL_PROJECT_ID;
    if (projectId) {
      return { type: 'project-id', projectId, environment };
    }

    return undefined;
  }

  public async resolveBundledDefinitionsLookup(): Promise<BundledDefinitionsLookup> {
    const lookup = this.getStaticBundledDefinitionsLookup();
    if (lookup) {
      return lookup;
    }

    // VERCEL_ENV does not name the environment, so only the token can.
    const projectId =
      this.sourceProjectId || process.env.VERCEL_PROJECT_ID || undefined;
    let oidcToken: string;
    try {
      oidcToken = await this.resolveToken();
    } catch (error) {
      // The project is known without a token, and the bundle is the fallback
      // for exactly this case, so read it without checking the environment.
      if (projectId) {
        return { type: 'project-id', projectId, environment: undefined };
      }
      throw error;
    }
    const payload = parseOidcTokenPayload(oidcToken);
    return {
      type: 'project-id',
      projectId: projectId ?? getProjectId(payload),
      environment: getEnvironment(payload),
    };
  }
}
