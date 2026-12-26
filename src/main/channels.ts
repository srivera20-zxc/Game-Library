/** Shared by ipc.ts and the preload script. */
export const SNAPSHOT_CHANNEL = 'library:snapshot'
export const callChannel = (method: string): string => `library:${method}`
