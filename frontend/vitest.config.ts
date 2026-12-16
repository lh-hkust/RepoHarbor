import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// On Windows, vitest defaults to one worker per logical core minus one (27 on
// the 28-core machines where the full suite flakes). With that many workers
// competing for the CPU, the heavy UI test files (BatchAddReposModal,
// SettingsView, RepositoryModal, RemoveFromDockDialog, AddSyncItemModal) hit
// the 5000 ms default test timeout whenever the machine has other load, so a
// full run fails on a different set of files each time while every file
// passes alone.
// Capping the pool keeps `npm test` and `./scripts/check.sh` stable there;
// other platforms keep vitest's default. `VITEST_MAX_WORKERS` is read by
// vitest itself and overrides this file, so an explicit value is left alone.
const windowsPoolLimit =
  process.platform === 'win32' && process.env.VITEST_MAX_WORKERS === undefined
    ? { maxWorkers: 4 }
    : {};

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    globals: true,
    setupFiles: ['./src/test-setup.ts'],
    ...windowsPoolLimit,
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/__tests__/**', 'src/test-*.ts*', 'src/__mocks__/**', 'src/main.tsx'],
    },
  },
});
