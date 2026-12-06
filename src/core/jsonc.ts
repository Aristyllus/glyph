/**
 * Minimal JSON-with-comments parser for tsconfig-style files.
 * Falls back to comment/trailing-comma stripping only when plain JSON fails.
 */
export function parseJsonc<T = unknown>(text: string): T | null {
  try {
    return JSON.parse(text) as T;
  } catch {
    // Fall through to lenient parsing.
  }

  const stripped = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/.*$/gm, '$1')
    .replace(/,\s*([}\]])/g, '$1');

  try {
    return JSON.parse(stripped) as T;
  } catch {
    return null;
  }
}
