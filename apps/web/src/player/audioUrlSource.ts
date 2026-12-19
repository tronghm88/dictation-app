import { createContext } from 'react';

/** Gets a fresh (short-lived) link to the stored audio of an audio lesson. */
export type AudioUrlSource = (videoId: string) => Promise<{ url: string }>;

/**
 * Where `usePlayer` gets audio links. Without a provider (the learner app) it uses the learner
 * api (`GET /videos/{id}/audio`); the lesson editor provides the source of its `EditorApi`.
 */
export const AudioUrlSourceContext = createContext<AudioUrlSource | null>(null);
