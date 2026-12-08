/**
 * Generates a short random label (always 8 base-36 characters).
 * Uses Math.random for speed and portability: crypto.randomUUID is unavailable in non-secure browser contexts.
 */
export function uniqueLabel(): string {
  return Math.random().toString(36).slice(2, 10).padEnd(8, '0');
}
