import type { UserRole } from '../../config/constants.js';

export interface AuthenticatedUser {
  id: string;
  role: UserRole;
  tokenFamilyId: string;
  tokenId: string;
}

export interface CursorPageMeta {
  limit: number;
  hasNextPage: boolean;
  nextCursor: string | null;
}

export interface PaginatedResult<T> {
  items: T[];
  meta: CursorPageMeta;
}

/**
 * Architectural boundary interfaces for upcoming AI Voice Interviewer modules.
 * Concrete provider implementations will be added in infrastructure/providers/* when enabled.
 */
export interface AIProviderBoundary {
  generateResponse(input: {
    systemPrompt: string;
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>;
    signal?: AbortSignal;
  }): Promise<{ text: string; usageTokens?: number }>;
}

export interface SpeechProviderBoundary {
  transcribe(input: {
    audioStream: ReadableStream<Uint8Array>;
    mimeType: string;
    signal?: AbortSignal;
  }): Promise<{ transcript: string }>;
  synthesize(input: {
    text: string;
    voiceId?: string;
    signal?: AbortSignal;
  }): Promise<ReadableStream<Uint8Array>>;
}
