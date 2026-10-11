/**
 * ColorModeContext — compatibility alias for ConfigContext.
 *
 * This module re-exports `useConfig` as `useColorMode` so that existing
 * components importing from `ColorModeContext` continue to work.
 * New code should import `useConfig` from `ConfigContext` directly.
 */
export { useConfig as useColorMode } from './ConfigContext';