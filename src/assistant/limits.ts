/**
 * Shared assistant limits. Imported by BOTH the browser bundle and the Node server,
 * so this file must stay free of runtime-specific imports and TypeScript-only runtime syntax
 * (no enums, no parameter properties).
 */
export const PROFILE_MAX_CHARS = 6000
export const ABOUT_ME_MAX_CHARS = 1500
export const MEMORY_NOTE_MAX_CHARS = 240
export const MEMORY_NOTES_MAX = 50
export const THREAD_SUMMARY_MAX_CHARS = 3000

/** Last messages of the active thread that are sent verbatim with every request. */
export const CONTEXT_RECENT_MESSAGES = 8
/** A thread is summarized lazily once it holds more messages than this. */
export const SUMMARIZE_THRESHOLD_MESSAGES = 20
/** Hard cap of model round-trips for a single user message. */
export const MAX_MODEL_CALLS_PER_TURN = 3
/** Cap on a single serialized tool result sent back to the model. */
export const TOOL_RESULT_MAX_CHARS = 8000
/** Compact planner profile target: about 1500 tokens (~4 chars/token). */
export const PROFILE_TARGET_CHARS = 6000
export const MESSAGE_MAX_CHARS = 4000
export const THREAD_TITLE_MAX_CHARS = 80
