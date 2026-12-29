import { describe, it, expect, afterEach } from 'vitest';
import { systemDrive } from '../components/shared/systemDrive';

describe('systemDrive', () => {
  const originalProcess = (globalThis as { process?: unknown }).process;

  afterEach(() => {
    // Restore the original process global after each test.
    if (originalProcess === undefined) {
      delete (globalThis as { process?: unknown }).process;
    } else {
      (globalThis as { process?: unknown }).process = originalProcess;
    }
  });

  it('returns the SystemDrive env value when process is defined', () => {
    (globalThis as { process?: { env: Record<string, string | undefined> } }).process = {
      env: { SystemDrive: 'D:' },
    };
    expect(systemDrive()).toBe('D:');
  });

  it('falls back to C: when SystemDrive is not set', () => {
    (globalThis as { process?: { env: Record<string, string | undefined> } }).process = {
      env: {},
    };
    expect(systemDrive()).toBe('C:');
  });

  it('falls back to C: when process is undefined (browser dev mode)', () => {
    delete (globalThis as { process?: unknown }).process;
    expect(systemDrive()).toBe('C:');
  });

  it('falls back to C: when process.env is undefined', () => {
    (globalThis as { process?: unknown }).process = {};
    expect(systemDrive()).toBe('C:');
  });
});
