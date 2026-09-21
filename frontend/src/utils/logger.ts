const isDev = import.meta.env.DEV;

export const logger = {
  error: (msg: string, ...args: unknown[]) => {
    console.error(msg, ...args);
  },
  warn: (msg: string, ...args: unknown[]) => {
    console.warn(msg, ...args);
  },
  info: (msg: string, ...args: unknown[]) => {
    if (isDev) console.info(msg, ...args);
  },
  debug: (msg: string, ...args: unknown[]) => {
    if (isDev) console.debug(msg, ...args);
  },
};

