// @:framework-owned - DO NOT EDIT. Code installed by /modules/ai@0.1.0. No drift check runs in this repository.
//
// Shared schemas for OpenAI-compatible AI calls. Safe to import from client
// components: this file has no server-only imports and does not expose secrets
// or any LLM SDK. The server-only client (src/lib/ai/client.ts) uses the
// message shape for structured JSON calls.

import { z } from 'zod';

export const chatMessageSchema = z.object({
  role: z.enum(['system', 'user', 'assistant']),
  content: z.string().min(1),
});

export type ChatMessage = z.infer<typeof chatMessageSchema>;
