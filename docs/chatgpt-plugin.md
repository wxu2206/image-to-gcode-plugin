# ChatGPT workspace

`import_chat_file` requires a file reference from ChatGPT and accepts initial dimensions, placement, and drawing or travel speeds. Use it for an attachment or a ChatGPT-generated image that the host exposes as a file. `open_workspace` handles text and manual file selection. Settings use millimetres, degrees, and millimetres per minute. The Worker returns the validated settings, an MCP Apps resource reference, and any attachment reference in private widget metadata. Generation and export happen in the widget. The server has no job store and does not download attachment bytes.

The Worker uses stateless Streamable HTTP at `/mcp`. It serves the built workspace from `ui://image-to-gcode/workspace.html`. The widget uses the MCP Apps host bridge to receive tool results and host context. The standalone Vite preview runs the same workspace without a ChatGPT host.

The Worker validates tool parameters and attachment download URLs, limits MCP requests to 64 KiB, and rejects compressed request bodies and unapproved cross-origin browser requests. Responses from `/mcp` and `/health` carry `Cache-Control: no-store`. The widget allows connections to the supported ChatGPT file delivery origins and downloads attachments directly with a size limit. Its bundled browser workers perform document extraction and conversion. A host that blocks local workers cannot perform those conversions.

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

Refresh the app's tool list after deploying an update and confirm **Import a ChatGPT file** is listed.

1. Start a chat with the app enabled and attach a small PNG or SVG. Ask, “Convert this attachment in Image to G-code. Make it 100 mm wide, draw at 1,200 mm/min, and set travel to 2,400 mm/min.”
2. Confirm that the widget opens the attachment, applies the settings, and generates a preview. If ChatGPT cannot supply a supported download, use the workspace file picker. The requested settings apply to that file too.
3. Ask to make the drawing 80 mm wide and change the drawing speed to 900 mm/min. On hosts that support active-widget tools, verify that the new settings apply to the same source. Check the preview, estimated time, and work-area warnings.
4. Configure the actual controller's pen or laser commands if required. Verify an invalid profile or out-of-bounds movement blocks export. With a valid job, inspect and copy or download the G-code. Availability of clipboard and downloads depends on the host.
5. Try a text document with multiple pages, a malformed file, a narrow viewport, and both host themes. Check recovery by replacing the invalid source with a supported file.

The developer settings and real ChatGPT tests are separate from local browser and MCP checks. Keep a record of the ChatGPT account and client used, including any missing host capabilities.

The server tool accepts one attachment using ChatGPT's file parameter API. Hosts that support widget tools can also update the active workspace and read its confirmed dimensions and speeds. Manual controls are always available, and reopening the widget may require reselecting the source. [ChatGPT file input reference](https://developers.openai.com/plugins/reference)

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

Text wraps to the selected paper size and margins. Width, height, and Fit to paper scale the plotted output. Text and custom paper dimensions for text are limited to 2,000 mm on either axis.

The widget asks for coarser detail or a smaller drawing when the upstream complexity estimate exceeds 250,000 movements. This guard keeps automatic conversion responsive in an embedded view.
