/**
 * This module contains functions to create and revoke GitHub App installation access tokens.
 *
 * It doesn't authenticate as a GitHub App itself.
 * You build an Octokit client authenticated as the app and pass it in, so this
 * module has no runtime dependency and you keep one Octokit in your dependency
 * tree instead of two.
 *
 * @example
 * ```ts
 * import { Octokit } from "@octokit/rest";
 * import { createAppAuth } from "@octokit/auth-app";
 * import { create, hasExpired, revoke } from "@suzuki-shunsuke/github-app-token";
 *
 * // Create a GitHub App installation access token.
 * const appOctokit = new Octokit({
 *   authStrategy: createAppAuth,
 *   auth: {
 *     appId: "123456",
 *     privateKey,
 *   },
 * });
 * const token = await create({
 *   octokit: appOctokit,
 *   owner: "suzuki-shunsuke",
 *   repositories: ["tfcmt"],
 *   permissions: {
 *     issues: "write",
 *   },
 * });
 *
 * const octokit = github.getOctokit(token.token);
 * // Use octokit...
 * if (!hasExpired(token.expiresAt)) { // Check if the token has expired.
 *   await revoke(token.token); // Revoke the token.
 * }
 * ```
 *
 * @example
 * ```ts
 * // When the private key is stored in a KMS or a HSM and can't be exported,
 * // authenticate the app with a createJwt callback instead of a private key.
 * import { createJwt } from "@suzuki-shunsuke/github-app-jwt-aws-kms";
 *
 * const appOctokit = new Octokit({
 *   authStrategy: createAppAuth,
 *   auth: {
 *     appId: "123456",
 *     createJwt: createJwt({
 *       keyId: "arn:aws:kms:us-east-1:123456789012:key/00000000-0000-0000-0000-000000000000",
 *     }),
 *   },
 * });
 * ```
 *
 * @example
 * ```ts
 * // Request a permission only when the installation has it.
 * import { getInstallation } from "@suzuki-shunsuke/github-app-token";
 *
 * const installation = await getInstallation({
 *   octokit: appOctokit,
 *   owner: "suzuki-shunsuke",
 * });
 * const token = await create({
 *   octokit: appOctokit,
 *   owner: "suzuki-shunsuke",
 *   permissions: installation.permissions.workflows === "write"
 *     ? { contents: "write", workflows: "write" }
 *     : { contents: "write" },
 *   installation, // create doesn't get the installation again.
 * });
 * ```
 *
 * @module
 */

import type { components } from "@octokit/openapi-types";

/**
 * The part of an Octokit client which this module uses.
 *
 * Octokit clients from @octokit/rest, @octokit/core and @actions/github all
 * satisfy this type, so you can simply pass one.
 * It's declared structurally so that this module has no runtime dependency and
 * so that you can pass a stub in tests.
 */
export type Client = {
  request: (
    route: string,
    parameters?: Record<string, unknown>,
  ) => Promise<{ data: unknown }>;
};

/** Permissions of an installation access token. */
export type Permissions = components["schemas"]["app-permissions"];

/** Inputs which are common to all installation targets. */
export type CommonInputs = {
  /**
   * An Octokit client authenticated as a GitHub App.
   *
   * Build it with @octokit/auth-app, passing either a private key or a
   * createJwt callback.
   */
  octokit: Client;
  permissions?: Permissions;
  /**
   * The installation which getInstallation returned.
   *
   * When it's set, create doesn't get the installation again.
   * It must be the installation of owner or enterprise.
   */
  installation?: InstallationRef;
};

/** Inputs targeting the installation of a user or an organization. */
export type OwnerInputs = CommonInputs & {
  owner: string;
  /** It defaults to every repository the installation can access. */
  repositories?: string[];
  enterprise?: never;
};

/** Inputs targeting the installation of an enterprise account. */
export type EnterpriseInputs = CommonInputs & {
  /** The slug of the enterprise account. */
  enterprise: string;
  owner?: never;
  repositories?: never;
};

/**
 * Inputs of the create function.
 *
 * owner and enterprise are mutually exclusive.
 * Either of them must be set.
 */
export type Inputs = OwnerInputs | EnterpriseInputs;

/** The part of an installation which create needs. */
export type InstallationRef = {
  id: number;
  /** The slug of the GitHub App, as GitHub reports it for the installation. */
  appSlug: string;
};

/** A GitHub App installation. */
export type Installation = InstallationRef & {
  /** The permissions granted to the installation. */
  permissions: Permissions;
};

/**
 * Inputs of the getInstallation function.
 *
 * owner and enterprise are mutually exclusive.
 * Either of them must be set.
 */
export type InstallationInputs =
  & {
    /** An Octokit client authenticated as a GitHub App. */
    octokit: Client;
  }
  & (
    | { owner: string; enterprise?: never }
    | {
      /** The slug of the enterprise account. */
      enterprise: string;
      owner?: never;
    }
  );

export type Token = {
  token: string;
  expiresAt: string;
  installationId: number;
  /** The slug of the GitHub App, as GitHub reports it for the installation. */
  appSlug: string;
};

/** This function returns true if the token has expired. */
export const hasExpired = (expiresAt: string): boolean => {
  const expires = new Date(expiresAt).getTime();
  const now = Date.now();
  return now >= expires;
};

const request = async <T>(
  octokit: Client,
  route: string,
  parameters?: Record<string, unknown>,
): Promise<T> => {
  const response = await octokit.request(route, parameters);
  // The route determines the response body, which Octokit types as any.
  return response.data as T;
};

/**
 * This function gets the installation of a user, an organization, or an
 * enterprise account.
 *
 * It lets you decide the permissions of a token by the permissions granted to
 * the installation. Pass the result to create so that it doesn't get the
 * installation again.
 */
export const getInstallation = async (
  inputs: InstallationInputs,
): Promise<Installation> => {
  const installation = inputs.enterprise
    ? await request<components["schemas"]["installation"]>(
      inputs.octokit,
      "GET /enterprises/{enterprise}/installation",
      {
        enterprise: inputs.enterprise,
      },
    )
    // This endpoint works for organizations as well as users.
    : await request<components["schemas"]["installation"]>(
      inputs.octokit,
      "GET /users/{username}/installation",
      {
        username: inputs.owner,
      },
    );
  return {
    id: installation.id,
    appSlug: installation.app_slug,
    permissions: installation.permissions,
  };
};

/** This function generates a new installation access token. */
export const create = async (
  inputs: Inputs,
): Promise<Token> => {
  const installation = inputs.installation ?? await getInstallation(inputs);
  const token = await request<components["schemas"]["installation-token"]>(
    inputs.octokit,
    "POST /app/installations/{installation_id}/access_tokens",
    {
      installation_id: installation.id,
      permissions: inputs.permissions,
      repositories: inputs.repositories,
    },
  );
  return {
    token: token.token,
    expiresAt: token.expires_at,
    installationId: installation.id,
    appSlug: installation.appSlug,
  };
};

/** The default GitHub API base URL. */
const defaultBaseUrl = "https://api.github.com";

/** Options of the revoke function. */
export type RevokeOptions = {
  /** The GitHub API base URL. It defaults to https://api.github.com. */
  baseUrl?: string;
  /**
   * A fetch function.
   *
   * It defaults to globalThis.fetch.
   * Pass one behind a proxy, such as @actions/github's getProxyFetch, as
   * revoke has no client to inherit the setting from.
   */
  fetch?: typeof globalThis.fetch;
};

/**
 * This function revokes the installation access token.
 *
 * It doesn't need an Octokit client, as the token is the only credential
 * required.
 */
export const revoke = async (
  token: string,
  options: RevokeOptions = {},
): Promise<void> => {
  const baseUrl = options.baseUrl ?? defaultBaseUrl;
  const fetchFn = options.fetch ?? globalThis.fetch;
  const response = await fetchFn(
    `${baseUrl.replace(/\/+$/, "")}/installation/token`,
    {
      method: "DELETE",
      headers: {
        authorization: `Bearer ${token}`,
        accept: "application/vnd.github+json",
        "x-github-api-version": "2022-11-28",
      },
    },
  );
  if (!response.ok) {
    throw new Error(
      `failed to revoke the installation access token: ${response.status} ${response.statusText}`,
    );
  }
};
