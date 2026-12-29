# ChatGPT workspace

`open_workspace` opens the Image to G-code widget and accepts initial conversion settings in millimetres and degrees. The Worker returns the validated settings and an MCP Apps resource reference. Generation and export happen in the widget. The server has no job store and cannot inspect local files, previews, or output G-code.

The Worker uses stateless Streamable HTTP at `/mcp`. It serves the built workspace from `ui://image-to-gcode/workspace.html`. The widget uses the MCP Apps host bridge to receive tool results and host context. The standalone Vite preview runs the same workspace without a ChatGPT host.

The Worker validates tool parameters, limits MCP requests to 64 KiB, and rejects compressed request bodies and unapproved cross-origin browser requests. Responses from `/mcp` and `/health` carry `Cache-Control: no-store`. The widget resource declares no external connection or resource domains. Its bundled browser workers perform document extraction and conversion. A host that blocks local workers cannot perform those conversions.

## Local development

Run the following from this repository with Node.js 24 selected.

~~~bash
npm ci
npm run dev
~~~

For a Worker runtime check, run the build and start Wrangler in one terminal. Run the smoke check against the address printed by Wrangler in another.

~~~bash
npm run build
npm run worker:dev
node scripts/check-deployment.mjs http://127.0.0.1:8787/mcp
~~~

The smoke check verifies health, MCP initialization, tool and resource discovery, widget retrieval, accepted tool input, and invalid input handling. Use the same script with the public HTTPS endpoint for a deployed check.

Build the widget, then run the browser regression suite with `npm run test:browser`. It launches installed Chrome with sandboxing enabled. Set `BROWSER_EXECUTABLE` to a sandbox-capable Chrome or Chromium executable if the default Chrome channel is unavailable. If Chromium cannot start from a restricted Cloud terminal, use the managed Cloud Desktop browser for manual checks or run the suite in GitHub Actions. Browser checks exercise conversion and the workspace independently of a ChatGPT session.

## Check the app in ChatGPT

Once [the Worker deploys and passes its checks](cloudflare-deployment.md), enable developer mode in an authorized ChatGPT account and create an app pointing to `https://mcp.imagetogcode.ca/mcp`. The Worker is public and does not require app credentials. Follow OpenAI's current connection instructions if the settings labels differ or app creation requires workspace permission. [Connect to ChatGPT](https://developers.openai.com/plugins/deploy/connect-chatgpt)

1. Start a chat with the app enabled. Ask, “Open Image to G-code for an A4 portrait drawing, 100 mm wide.”
2. Use the workspace file picker to import a small PNG or SVG. The app currently reads files selected in its own picker. Download the source from the chat first if it only exists as a conversation attachment.
3. Change the width and rotation in the widget. Check the preview, movement count, time estimate, and work-area warnings. Zoom the toolpath and check whether travel moves can be distinguished from working moves.
4. Configure the actual controller's pen or laser commands if required. Verify an invalid profile or out-of-bounds movement blocks export. With a valid job, inspect and copy or download the G-code. Availability of clipboard and downloads depends on the host.
5. Try a text document with multiple pages, a malformed file, a narrow viewport, and both host themes. Check recovery by replacing the invalid source with a supported file.

The developer settings and real ChatGPT tests are separate from local browser and MCP checks. Keep a record of the ChatGPT account and client used, including any missing host capabilities.

The server tool opens a workspace with initial settings. Hosts that support widget tools can also expose adjustments and the active job summary for that workspace. Manual controls are always available, and reopening the widget may require reselecting the source.

## Shared engine

`vendor/image-to-gcode/REVISION` records the exact commit supplying the shared engine. The snapshot contains upstream source, machine post-processors, workers, preview utilities, fonts, and licenses. The plugin's engine adapter connects those modules to the embedded workspace. The worker packs canonical movements for preview and regenerates the same movements for on-demand export with the same geometry, settings, and machine profile. Browser tests compare preview coordinates and exported G-code to the standalone pipeline. Upstream text layout and export preserve authored stroke order.

To update the engine, review the upstream revision and change the pin, then run the refresh against a local checkout containing that commit. Land updates to the snapshot and pin together.

~~~bash
npm run vendor:refresh -- /path/to/image-to-gcode
npm test
npm run typecheck
npm run lint
npm run build
npm run worker:check
~~~

CI regenerates the snapshot and tests the original application at the pinned commit. Keep widget changes in the adapter or UI. For a shared conversion fix, patch upstream first and update the pin after review.

## Source limits

- **PNG, JPEG, and WebP:** Up to 40 MiB compressed and 48 million source pixels.
- **SVG:** Up to 5 MiB, with additional limits on geometry complexity. The original parser ignores external resources and unsupported elements.
- **DOCX and text-based PDF:** Up to 25 MiB and 500,000 extracted characters. PDF source pages are limited to 500. The extractor keeps text and supported page boundaries. Scans require OCR outside the app.
- **Typed text:** Up to 500,000 characters in the local workspace editor. The optional ChatGPT tool text parameter accepts up to 8,000 characters. The writing fonts cover printable ASCII.

The widget asks for coarser detail or a smaller drawing when the upstream complexity estimate exceeds 250,000 movements. This guard keeps automatic conversion responsive in an embedded view.
