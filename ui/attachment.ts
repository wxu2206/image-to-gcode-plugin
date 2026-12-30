import { attachmentOrigins, type WorkspaceFile } from '../shared/workspace';

const MAX_ATTACHMENT_BYTES = 40 * 1024 * 1024;
const DOCX = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const extensions = new Map([
  ['image/png', '.png'],
  ['image/jpeg', '.jpg'],
  ['image/jpg', '.jpg'],
  ['image/webp', '.webp'],
  ['image/svg+xml', '.svg'],
  ['application/svg+xml', '.svg'],
  ['application/pdf', '.pdf'],
  [DOCX, '.docx'],
]);

type ChatGPTFileBridge = {
  getFileDownloadUrl?: (input: { fileId: string }) => Promise<{ downloadUrl: string }>;
};

function attachmentUrl(candidate: string): URL {
  const url = new URL(candidate);
  if (!attachmentOrigins.includes(url.origin) || url.username || url.password || url.hash) {
    throw new Error('Unsupported attachment download address.');
  }
  if (url.hostname === 'chatgpt.com' && url.pathname !== '/backend-api/estuary/content'
    && !url.pathname.startsWith('/backend-api/files/download/')) {
    throw new Error('Unsupported ChatGPT attachment path.');
  }
  return url;
}

// The engine checks the complete file. A signature supplies a filename only
// when the reference and download omit usable type and name information.
async function guessType(parts: BlobPart[]): Promise<string> {
  const prefix = new Uint8Array(await new Blob(parts).slice(0, 4096).arrayBuffer());
  const ascii = new TextDecoder().decode(prefix);
  if (prefix[0] === 0x89 && ascii.slice(1, 4) === 'PNG') return 'image/png';
  if (prefix[0] === 0xff && prefix[1] === 0xd8 && prefix[2] === 0xff) return 'image/jpeg';
  if (ascii.startsWith('RIFF') && ascii.slice(8, 12) === 'WEBP') return 'image/webp';
  if (ascii.startsWith('%PDF-')) return 'application/pdf';
  if (ascii.startsWith('PK\x03\x04')) return DOCX;
  if (/<svg(?:\s|>)/.test(ascii)) return 'image/svg+xml';
  return '';
}

async function downloadFile(url: URL, file: WorkspaceFile, signal: AbortSignal): Promise<File> {
  const response = await fetch(url, {
    signal,
    credentials: 'omit',
    redirect: 'error',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });
  if (!response.ok || !response.body) {
    void response.body?.cancel().catch(() => undefined);
    throw new Error('The attachment download is unavailable.');
  }
  if (Number(response.headers.get('content-length')) > MAX_ATTACHMENT_BYTES) {
    void response.body.cancel().catch(() => undefined);
    throw new RangeError('Choose an attachment smaller than 40 MB.');
  }

  const reader = response.body.getReader();
  const parts: Uint8Array<ArrayBuffer>[] = [];
  let size = 0;
  try {
    while (true) {
      const chunk = await reader.read();
      if (chunk.done) break;
      size += chunk.value.byteLength;
      if (size > MAX_ATTACHMENT_BYTES) throw new RangeError('Choose an attachment smaller than 40 MB.');
      parts.push(chunk.value);
    }
  } finally {
    void reader.cancel().catch(() => undefined);
  }
  if (!size) throw new Error('The attachment is empty.');

  const responseType = response.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() ?? '';
  const suppliedType = file.mime_type?.trim().toLowerCase() ?? '';
  const name = file.file_name?.split(/[\\/]/).at(-1)?.replace(/\p{Cc}/gu, '').trim();
  const mime = extensions.has(suppliedType) ? suppliedType : extensions.has(responseType) ? responseType : name ? '' : await guessType(parts);
  return new File(parts, name || `chat-attachment${extensions.get(mime) ?? ''}`, { type: mime });
}

export async function readAttachment(file: WorkspaceFile, signal: AbortSignal): Promise<File> {
  const deadline = AbortSignal.any([signal, AbortSignal.timeout(30_000)]);
  deadline.throwIfAborted();
  try {
    return await downloadFile(attachmentUrl(file.download_url), file, deadline);
  } catch (error) {
    if (error instanceof RangeError) throw error;
    deadline.throwIfAborted();
  }

  const bridge = (window as Window & { openai?: ChatGPTFileBridge }).openai;
  if (typeof bridge?.getFileDownloadUrl === 'function') {
    const { downloadUrl } = await new Promise<{ downloadUrl: string }>((resolve, reject) => {
      const aborted = () => reject(deadline.reason);
      deadline.addEventListener('abort', aborted, { once: true });
      Promise.resolve().then(() => bridge.getFileDownloadUrl!({ fileId: file.file_id }))
        .then(resolve, reject).finally(() => deadline.removeEventListener('abort', aborted));
    });
    deadline.throwIfAborted();
    return downloadFile(attachmentUrl(downloadUrl), file, deadline);
  }
  throw new Error('ChatGPT did not provide an accessible download for this attachment.');
}
