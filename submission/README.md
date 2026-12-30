# Image to G-code submission

Review the listing, policy URLs, and artwork against the form in the OpenAI developer dashboard before uploading. The production endpoint, policy pages, and ChatGPT screenshots need live verification for submission. [ChatGPT plugin documentation](https://developers.openai.com/plugins/)

## Listing

**Name**

Image to G-code

**Short description**

Preview and export G-code from images, SVG, and plotter text.

**Long description**

Turn a raster image, SVG, typed text, or supported document into a toolpath in ChatGPT. Set the drawing size and paper placement, choose a machine profile, and preview working and travel movements before exporting. The workspace uses the same local conversion engine as the open-source Image to G-code website. Review preflight results and inspect the output before using it on hardware.

**Website**

https://imagetogcode.ca/

**Support**

https://github.com/wxu2206/image-to-gcode/issues

**MCP endpoint**

https://mcp.imagetogcode.ca/mcp

**Authentication**

Public. No separate app account or reviewer credentials.

**Privacy and terms**

[Privacy notice](../docs/privacy.md) and [draft terms](terms.md). Before submitting, approve and publish these pages on a stable public URL you control. Provide the resulting URLs in the submission form.

**Artwork**

[1024 × 1024 icon](icon-1024.png) and [512 × 512 icon](icon-512.png), derived from [the upstream logo](https://github.com/wxu2206/image-to-gcode/blob/d6e37562908a6b814a3f1624861f03954c3cc77e/assets/social-preview.svg). The square [SVG source](icon.svg) retains the original mark and colors.

## Reviewer instructions

1. Open Image to G-code in ChatGPT using the MCP endpoint. No sign-in to the app is required.
2. Attach the example SVG in ChatGPT and ask, “Convert this attachment in Image to G-code at 100 mm wide and 1,200 mm/min.” Verify the widget imports the file and applies both settings. The workspace file picker is available as a fallback. [Example SVG](reviewer-fixture.svg)
3. Check the drawing preview. Change drawing rotation and confirm that working and travel moves update. Set the work area smaller than the drawing to check export preflight.
4. Restore a suitable work area, inspect the G-code, and try download or copy when available in the host. There is no need to run the G-code on hardware.
5. For a text workflow, open the app from a request to plot “Hello” and check the text preview. Try a text-based PDF or DOCX using the picker.

Representative directory screenshots should show an actual ChatGPT session. Capture the loaded toolpath with settings and one export-preflight state, using a non-sensitive sample. Use the current submission form to confirm upload dimensions and required layout.

## Example prompts

- Open Image to G-code for a 100 mm wide drawing on A4 portrait paper.
- Set up a Letter landscape sheet for my pen plotter.
- Open a workspace for plotting “Hello” in stroke lettering.
- Open a workspace so I can preview a rotated SVG toolpath.

## Data and limitations

The server receives the structured MCP tool call, including a temporary attachment reference when ChatGPT supplies one. The widget downloads attachment bytes directly from ChatGPT file delivery origins. File-picker input, local editor text, conversion data, and output files stay in the active browser workspace. Text explicitly supplied as a ChatGPT tool parameter goes through ChatGPT and the Worker. Clipboard and downloads depend on the host. Document extraction handles text and page breaks within supported formats. Scans require external OCR. Preview and export support validation and inspection for a user-operated machine.
