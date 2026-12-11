/** Types for the plain-JS dev launcher (`scripts/dev.mjs`). */

export declare function expandHome(path: string, homeDir?: string): string;

export declare function resolveDevDbPath(
  env?: Record<string, string | undefined>,
  homeDir?: string,
): string;

export declare function buildDevEnv(
  env?: Record<string, string | undefined>,
): Record<string, string>;
