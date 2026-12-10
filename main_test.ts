import { assertEquals, assertRejects } from "@std/assert";
import { Octokit } from "@octokit/rest";
import {
  type Client,
  create,
  getInstallation,
  hasExpired,
  type Inputs,
  type Installation,
  type InstallationInputs,
  revoke,
} from "./main.ts";

type RequestLog = {
  route: string;
  parameters?: Record<string, unknown>;
};

/** This class records requests and returns canned responses. */
class FakeClient implements Client {
  readonly requests: RequestLog[] = [];

  constructor(private readonly responses: Record<string, unknown> = {}) {}

  request(
    route: string,
    parameters?: Record<string, unknown>,
  ): Promise<{ data: unknown }> {
    this.requests.push({ route, parameters });
    return Promise.resolve({ data: this.responses[route] });
  }
}

Deno.test("hasExpired", () => {
  assertEquals(hasExpired("2000-01-01T00:00:00Z"), true);
  assertEquals(hasExpired(new Date(Date.now() + 60_000).toISOString()), false);
});

Deno.test("create generates an installation access token", async () => {
  const octokit = new FakeClient({
    "GET /users/{username}/installation": { id: 12345, app_slug: "test-app" },
    "POST /app/installations/{installation_id}/access_tokens": {
      token: "ghs_test",
      expires_at: "2100-01-01T00:00:00Z",
    },
  });

  const token = await create({
    octokit,
    owner: "suzuki-shunsuke",
    repositories: ["tfcmt"],
    permissions: {
      issues: "write",
    },
  });

  assertEquals(token, {
    token: "ghs_test",
    expiresAt: "2100-01-01T00:00:00Z",
    installationId: 12345,
    appSlug: "test-app",
  });
  assertEquals(octokit.requests, [
    {
      route: "GET /users/{username}/installation",
      parameters: { username: "suzuki-shunsuke" },
    },
    {
      route: "POST /app/installations/{installation_id}/access_tokens",
      parameters: {
        installation_id: 12345,
        permissions: { issues: "write" },
        repositories: ["tfcmt"],
      },
    },
  ]);
});

Deno.test("create omits permissions and repositories if they aren't set", async () => {
  const octokit = new FakeClient({
    "GET /users/{username}/installation": { id: 12345, app_slug: "test-app" },
    "POST /app/installations/{installation_id}/access_tokens": {
      token: "ghs_test",
      expires_at: "2100-01-01T00:00:00Z",
    },
  });

  await create({ octokit, owner: "suzuki-shunsuke" });

  assertEquals(octokit.requests[1].parameters, {
    installation_id: 12345,
    permissions: undefined,
    repositories: undefined,
  });
});

/** This function creates a fake fetch which records requests. */
const fakeFetch = (
  requests: Request[],
  response: Response,
): typeof globalThis.fetch =>
  ((url: string | URL | Request, init?: RequestInit) => {
    requests.push(new Request(String(url), init));
    return Promise.resolve(response);
  }) as typeof globalThis.fetch;

Deno.test("create targets an enterprise installation", async () => {
  const octokit = new FakeClient({
    "GET /enterprises/{enterprise}/installation": {
      id: 54321,
      app_slug: "test-app",
    },
    "POST /app/installations/{installation_id}/access_tokens": {
      token: "ghs_test",
      expires_at: "2100-01-01T00:00:00Z",
    },
  });

  const token = await create({ octokit, enterprise: "test-enterprise" });

  assertEquals(token.installationId, 54321);
  assertEquals(octokit.requests[0], {
    route: "GET /enterprises/{enterprise}/installation",
    parameters: { enterprise: "test-enterprise" },
  });
  assertEquals(octokit.requests[1].parameters?.installation_id, 54321);
});

Deno.test("getInstallation returns the permissions of the installation", async () => {
  const octokit = new FakeClient({
    "GET /users/{username}/installation": {
      id: 12345,
      app_slug: "test-app",
      permissions: { contents: "write", workflows: "write" },
    },
  });

  const installation = await getInstallation({
    octokit,
    owner: "suzuki-shunsuke",
  });

  assertEquals(installation, {
    id: 12345,
    appSlug: "test-app",
    permissions: { contents: "write", workflows: "write" },
  });
  assertEquals(octokit.requests, [
    {
      route: "GET /users/{username}/installation",
      parameters: { username: "suzuki-shunsuke" },
    },
  ]);
});

Deno.test("getInstallation targets an enterprise installation", async () => {
  const octokit = new FakeClient({
    "GET /enterprises/{enterprise}/installation": {
      id: 54321,
      app_slug: "test-app",
      permissions: { organization_administration: "read" },
    },
  });

  const installation = await getInstallation({
    octokit,
    enterprise: "test-enterprise",
  });

  assertEquals(installation.id, 54321);
  assertEquals(installation.permissions, {
    organization_administration: "read",
  });
  assertEquals(octokit.requests[0], {
    route: "GET /enterprises/{enterprise}/installation",
    parameters: { enterprise: "test-enterprise" },
  });
});

Deno.test("create doesn't get the installation if it's passed", async () => {
  const octokit = new FakeClient({
    "POST /app/installations/{installation_id}/access_tokens": {
      token: "ghs_test",
      expires_at: "2100-01-01T00:00:00Z",
    },
  });

  // The result of getInstallation, which has permissions too, can be passed.
  const installation: Installation = {
    id: 12345,
    appSlug: "test-app",
    permissions: { contents: "write" },
  };
  const token = await create({
    octokit,
    owner: "suzuki-shunsuke",
    permissions: { contents: "write" },
    installation,
  });

  assertEquals(token, {
    token: "ghs_test",
    expiresAt: "2100-01-01T00:00:00Z",
    installationId: 12345,
    appSlug: "test-app",
  });
  assertEquals(octokit.requests, [
    {
      route: "POST /app/installations/{installation_id}/access_tokens",
      parameters: {
        installation_id: 12345,
        permissions: { contents: "write" },
        repositories: undefined,
      },
    },
  ]);
});

Deno.test("InstallationInputs requires either owner or enterprise", () => {
  const octokit = new FakeClient();

  const withOwner: InstallationInputs = { octokit, owner: "suzuki-shunsuke" };
  const withEnterprise: InstallationInputs = {
    octokit,
    enterprise: "test-enterprise",
  };
  // @ts-expect-error owner and enterprise are mutually exclusive.
  const withBoth: InstallationInputs = {
    octokit,
    owner: "suzuki-shunsuke",
    enterprise: "test-enterprise",
  };
  // @ts-expect-error Either owner or enterprise is required.
  const withNeither: InstallationInputs = { octokit };

  assertEquals(
    [withOwner, withEnterprise, withBoth, withNeither].length,
    4,
  );
});

Deno.test("Inputs requires either owner or enterprise", () => {
  const octokit = new FakeClient();

  const withOwner: Inputs = { octokit, owner: "suzuki-shunsuke" };
  const withEnterprise: Inputs = { octokit, enterprise: "test-enterprise" };
  // @ts-expect-error owner and enterprise are mutually exclusive.
  const withBoth: Inputs = {
    octokit,
    owner: "suzuki-shunsuke",
    enterprise: "test-enterprise",
  };
  // @ts-expect-error Either owner or enterprise is required.
  const withNeither: Inputs = { octokit };

  assertEquals(
    [withOwner, withEnterprise, withBoth, withNeither].length,
    4,
  );
});

Deno.test("revoke revokes the installation access token", async () => {
  const requests: Request[] = [];

  await revoke("ghs_test", {
    fetch: fakeFetch(requests, new Response(null, { status: 204 })),
  });

  assertEquals(requests.length, 1);
  assertEquals(requests[0].url, "https://api.github.com/installation/token");
  assertEquals(requests[0].method, "DELETE");
  assertEquals(requests[0].headers.get("authorization"), "Bearer ghs_test");
});

Deno.test("revoke honours a GitHub Enterprise Server base URL", async () => {
  const requests: Request[] = [];

  await revoke("ghs_test", {
    baseUrl: "https://github.example.com/api/v3/",
    fetch: fakeFetch(requests, new Response(null, { status: 204 })),
  });

  assertEquals(
    requests[0].url,
    "https://github.example.com/api/v3/installation/token",
  );
});

Deno.test("revoke fails if GitHub rejects the request", async () => {
  await assertRejects(
    () =>
      revoke("ghs_test", {
        fetch: fakeFetch(
          [],
          new Response(null, { status: 401, statusText: "Unauthorized" }),
        ),
      }),
    Error,
    "failed to revoke the installation access token: 401",
  );
});

Deno.test("real Octokit clients satisfy the Client type", () => {
  // This module declares Client structurally so that it has no runtime
  // dependency. These assignments are the guarantee that real clients fit.
  const rest: Client = new Octokit();

  assertEquals(typeof rest.request, "function");
});
