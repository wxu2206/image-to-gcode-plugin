# Repository guidance

- Node 24, existing lockfile and repository-level tools only; no sudo, host package changes, global installation, or unrelated dependency changes.
- Preserve the upstream engine revision and reproducibility of the vendored snapshot. Do not fork the conversion algorithm to repair a widget-only bug.
- Review and test browser UI, MCP tool declarations/results, Worker endpoints, and the preflight/export path where affected. Run tests, type check, lint, build, Wrangler dry run and browser/MCP smoke tests; explicitly report any blocker. Never run an actual machine as a test.
- No secrets in sources, logs, PRs, public artifacts or model-visible results. No source image bytes or signed attachment references outside the intended widget-side flow. No Cloudflare security, permission, publication, merge or deployment changes without explicit approval.

## Code review

- Flag regressions in MCP contract compatibility, file schema discovery, private attachment transport and result visibility. The signed file reference must not appear in model-visible content or logs; keep validated permitted origins and manual fallback.
- Flag stale source or settings, preview/export disagreement, unsupported machine/postprocessor operations and bypassed export preflight. Require reproducible regression coverage for changed paths; do not claim a live host test from mock-only evidence.
- Flag deployment changes that weaken the exact main/hostname gate, production secret isolation, strict Worker health/MCP verification, or that hide independent standalone failures. Never turn a security challenge into a passing check; distinguish a successful upload from verified functionality.
