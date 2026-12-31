# image-to-gcode-plugin

> **Beta:** Review generated G-code, preflight warnings, and your machine configuration before running a job.

The ChatGPT app for [Image to G-code](https://github.com/wxu2206/image-to-gcode), a browser-based image, vector, and document converter for plotters, CNC routers, and compatible laser machines. The ChatGPT workspace uses the same conversion engine and post-processors as [the standalone app](https://imagetogcode.ca/).

* Ask ChatGPT to open an attached PNG, JPEG, WebP, SVG, DOCX, or text-based PDF in Image to G-code. You can also pick a file in the workspace or type text directly.
* Set drawing dimensions, paper placement, and drawing and travel speeds in the same request or in the workspace.
* Preview the toolpath, inspect the estimated runtime and validation results, then export G-code. Text and document jobs can span multiple output pages.

Conversion runs in the browser. The Worker serves the workspace and receives the settings supplied in ChatGPT tool calls. See the [privacy notice](docs/privacy.md) and [workspace guide](docs/chatgpt-plugin.md) for data handling and format limits.

## Getting started

~~~bash
nvm use
npm ci
npm run dev
~~~

To test the MCP server locally, run `npm run build` and `npm run worker:dev`. Run `npm test`, `npm run typecheck`, `npm run lint`, `npm run build`, and `npm run worker:check` before opening a pull request.

See the [Cloudflare deployment guide](docs/cloudflare-deployment.md), [ChatGPT test guide](docs/chatgpt-plugin.md), and [submission materials](submission/README.md).

## Safety

**Inspect generated G-code and verify machine configuration before use.** Check units, origin, work area, clearance, feeds, and controller commands on your machine. Runtime estimates are approximate. The workspace has no machine connection.

## Contributing

See [CONTRIBUTING.md](CONTRIBUTING.md) for the project workflow and [SECURITY.md](SECURITY.md) for private vulnerability reporting. The code and bundled stroke fonts retain their original MIT notices.

## Optional Sentry error reporting

The optional Cloudflare Worker integration reports only sanitized unexpected backend exceptions. Set the Worker binding `SENTRY_DSN` to the public DSN for the Image-to-Gcode Plugin project only when approving a monitored deployment. Without this binding, the Worker takes the existing uninstrumented path. Request bodies, MCP attachment references, user text, headers, cookies, local paths, session recordings, logs, metrics and traces are not collected. Widget/browser telemetry is intentionally not included, so its attachment-only network policy remains unchanged. No source maps are uploaded. Verify an approved staging exception and inspect its resulting event before rollout.
