# image-to-gcode-plugin

> **Beta:** Review generated G-code, preflight warnings, and your machine configuration before running a job.

The ChatGPT app for [Image to G-code](https://github.com/wxu2206/image-to-gcode), a browser-based image, vector, and document converter for plotters, CNC routers, and compatible laser machines. The ChatGPT workspace uses the same conversion engine and post-processors as [the standalone app](https://imagetogcode.ca/).

* Import PNG, JPEG, WebP, SVG, DOCX, or a text-based PDF using the workspace file picker. You can also type text directly.
* Set paper dimensions, position the drawing, and choose a machine profile.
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
