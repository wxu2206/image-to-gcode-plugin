import type { Transport } from '@modelcontextprotocol/sdk/shared/transport.js';
import { JSONRPCMessageSchema } from '@modelcontextprotocol/sdk/types.js';

export function hostTransport(parent: Window): Transport {
  function receive(event: MessageEvent<unknown>) {
    if (event.source !== parent) return;
    const message = JSONRPCMessageSchema.safeParse(event.data);
    if (message.success) transport.onmessage?.(message.data);
  }

  const transport: Transport = {
    async start() {
      window.addEventListener('message', receive);
    },
    async send(message) {
      // The MCP sandbox can have an opaque origin. Only address its parent.
      parent.postMessage(message, '*');
    },
    async close() {
      window.removeEventListener('message', receive);
      transport.onclose?.();
    },
  };
  return transport;
}
