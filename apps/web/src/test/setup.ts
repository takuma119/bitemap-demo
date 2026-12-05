import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { sep } from 'node:path';
import { afterEach } from 'vitest';

// Some tests read `design/v5-prototype/…` and `apps/web/src/…` relative to the
// repo root. `pnpm --filter @bitemap/web test` starts in apps/web, while the
// workspace-wide run starts at the root; make both see the same files.
if (process.cwd().endsWith(`${sep}apps${sep}web`)) process.chdir('../..');

afterEach(cleanup);
