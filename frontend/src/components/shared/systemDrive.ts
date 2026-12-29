/**
 * Resolves the Windows SystemDrive in a way that is safe under `npm run dev`,
 * where the browser bundle has no `process` global. Production builds run in
 * Node/Electron where `process.env.SystemDrive` is defined; in the browser we
 * fall back to `C:`. Callers previously accessed `process.env.SystemDrive`
 * directly, which crashed the dev server with `process is not defined`.
 */
export function systemDrive(): string {
  // Cast through an unknown record to avoid depending on @types/node here.
  const g = globalThis as unknown as { process?: { env?: Record<string, string | undefined> } };
  return g.process?.env?.SystemDrive || 'C:';
}
