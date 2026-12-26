import { createIndexedDbStore } from './indexedDbStore';

/** The recordings of this device. One instance for the whole app; the database opens on first use. */
export const recordingStore = createIndexedDbStore();
