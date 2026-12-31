# Cloudflare deployment

The intended production endpoints are `https://mcp.imagetogcode.ca/mcp` and `https://mcp.imagetogcode.ca/health`. The `image-to-gcode-chatgpt` Worker serves MCP and the built widget. The standalone website and Pages project use their own deployment.

## First deployment

Use the authorized Cloudflare connector for read-only account discovery and configuration. Check the account, zone, Worker name, plan, existing Pages project, DNS, Custom Domains, routes, and security rules. Confirm that `mcp.imagetogcode.ca` is available or already belongs to the intended Worker. If it belongs to another service, stop before replacing the association.

The hostname belongs in Wrangler's `routes` list as a Custom Domain. Cloudflare uses that association to provision DNS and TLS. Check for conflicts before enabling the route.

~~~jsonc
"routes": [{ "pattern": "mcp.imagetogcode.ca", "custom_domain": true }]
~~~

Use the supported authentication flow for [Cloudflare's official MCP service](https://mcp.cloudflare.com/mcp) if the connector is available in your client. Read the operation schema before sending account or zone changes. For an authorized upload from a development machine, use the pinned Wrangler CLI from this repository.

~~~bash
npm ci
npm exec -- wrangler whoami
npm run build
npm run worker:check
npm run deploy
~~~

`worker:check` packages the Worker and reports asset selection without uploading. The deployment command builds and uploads to the authenticated Cloudflare account. Confirm production Worker and Custom Domain readback after the upload.

## GitHub Actions release workflow

The manual production workflow runs from `main` after review. Configure GitHub's `production` environment with the `CLOUDFLARE_ACCOUNT_ID` variable and the `CLOUDFLARE_API_TOKEN` secret if repository-managed deployments are desired. Use Cloudflare's Edit Cloudflare Workers template scoped to the intended account and zone. Store the token only in GitHub's environment secret or use an already authorized Wrangler session for a local deployment. Verify the hostname first, then enter it when dispatching the workflow. No separate Pages or Cloudflare Git deployment workflow is required. [Cloudflare's GitHub Actions guidance](https://developers.cloudflare.com/workers/ci-cd/external-cicd/github-actions/)

The workflow has two independent jobs. The production Worker job builds, tests, uploads and strictly verifies its actual MCP and health endpoints. The standalone job checks both separately deployed public website URLs without production credentials. A standalone HTTP 403 or challenge remains a visible failed job; it does not invalidate or prevent the separately verified Worker deployment. The overall workflow may be red when the standalone check fails, so inspect each job and the Cloudflare deployment/version readback before reporting success. A failure of the Worker verification itself always fails the deployment job. Do not turn off Cloudflare protection or suppress failed checks to obtain a green run.

## Verify and diagnose

~~~bash
node scripts/check-deployment.mjs https://mcp.imagetogcode.ca/mcp
node scripts/check-standalone.mjs
~~~

Check public DNS and TLS once the Custom Domain activation completes. The smoke check uses HTTPS certificate validation, verifies the health response, and exercises MCP initialization, discovery, widget retrieval, attachment schema and synthetic private file metadata, and valid and invalid calls. The separately runnable standalone check verifies both site URLs, reports each result, and fails if either cannot be verified. The attachment metadata check does not perform a real ChatGPT upload or conversion; the browser harness tests that import path with a fixture. A normal browser GET to `/mcp` is not a protocol verification.

For HTTP 403 or unexpected HTML, inspect proxy and Cloudflare events to identify the source. Check whether a managed challenge applies to requests to `mcp.imagetogcode.ca/mcp`. Use the Cloudflare event record to establish the reason before proposing any protection changes. Do not weaken security or bypass a challenge; report unverified endpoints and review them through an authorized, normal browser or deployment dashboard. For a blank workspace, check resource retrieval, widget CSP and the ChatGPT client console, then use the local Vite preview to isolate a build problem from a host restriction. Follow the [ChatGPT checklist](chatgpt-plugin.md) after a public deployment passes.

## Limits and cost

The free-plan target is **CAD $0 per month in incremental Cloudflare charges** with an existing domain and Free plan, within Cloudflare's current limits. The Free Worker allowance is 100,000 requests per account per day and 10 ms of CPU per invocation. Worker memory is 128 MB, and each static asset can be at most 25 MiB. Conversion runs client-side and needs no Worker storage or AI binding. Verify the account plan, usage shared with other Workers, and CPU consumption after deployment. The estimate excludes domain renewal, taxes, and any existing infrastructure costs. [Pricing](https://developers.cloudflare.com/workers/platform/pricing/) · [Limits](https://developers.cloudflare.com/workers/platform/limits/) · [Custom Domains](https://developers.cloudflare.com/workers/configuration/routing/custom-domains/)
