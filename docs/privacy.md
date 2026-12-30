# Image to G-code app privacy notice

Image to G-code provides a browser workspace for generating, previewing, and exporting G-code. It does not require a separate account.

## Data sent to the app server

ChatGPT sends MCP requests to the Image to G-code Worker. These requests include protocol metadata and may include settings inferred from your prompt, such as dimensions and paper placement. When you ask ChatGPT to plot short text, that text can pass through the Worker to the workspace in the tool response. Use the workspace editor for private text. ChatGPT handles chat messages and conversation attachments under its own policies. [OpenAI Privacy Policy](https://openai.com/policies/privacy-policy/)

Cloudflare serves the Worker and handles normal request metadata, such as IP addresses, to operate and protect the service. The application does not create server-side jobs or log source files, document contents, settings, or G-code. Cloudflare infrastructure processing and retention are governed by its own policies. [Cloudflare Privacy Policy](https://www.cloudflare.com/privacypolicy/)

## Files and generated output

Files you select in the workspace and text you type into its editor are processed in the browser. The workspace retains source data, preview geometry, and generated output in memory for the active job. Replacing the source or closing the workspace removes access to that job. Copying or downloading G-code creates an output you control. The app does not store your work for later sessions or send it to an analytics service.

A source attached directly to a chat has already been provided to ChatGPT. When you ask the app to convert it, ChatGPT can pass an attachment ID, a temporary download URL, and optional file information through the Worker to the widget. The widget downloads the file from a supported ChatGPT file delivery origin and processes it in the browser. The Worker does not retrieve or store the file contents. The manual workspace file picker is a separate way to provide a source for local processing.

When the host supports it, the workspace sends ChatGPT a job summary with source type, dimensions, settings, movement count, estimated runtime, and preflight status. The summary omits file IDs, download URLs, file contents, file names, geometry, and G-code.

## Support

Use the project's public GitHub issues for ordinary questions. Do not attach private source files or include sensitive data in an issue. For vulnerabilities, use the project's private reporting process. [Support](https://github.com/wxu2206/image-to-gcode/issues) · [Security reporting](https://github.com/wxu2206/image-to-gcode/security/policy)
