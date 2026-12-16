import { alpha, type Theme } from '@mui/material/styles';

/**
 * Colors of a driver.js popover, taken from the MUI theme.
 *
 * The stylesheet of driver.js 1.14.0 hardcodes a white popover with dark text,
 * which is unreadable in dark mode. The UI layer therefore writes these values
 * as inline styles from the `onPopoverRender` callback and passes
 * `overlayColor` as the driver's `overlayColor` option.
 */
export interface TourPopoverStyles {
  /** Surface of the popover. */
  popoverBackground: string;
  /** Outline of the popover. */
  popoverBorder: string;
  popoverTitleColor: string;
  popoverDescriptionColor: string;
  /** Line between the description and the footer. */
  footerBorder: string;
  /** Fill of the primary button. */
  primaryButtonBackground: string;
  /** Label of the primary button. */
  primaryButtonColor: string;
  /** Outline of the primary button. */
  primaryButtonBorder: string;
  /** Label of the secondary button. */
  secondaryButtonColor: string;
  /** Color of the progress text, e.g. "1 of 3". */
  progressTextColor: string;
  /**
   * Translucent black that dims the page around the highlighted element. It
   * already carries its transparency, so the driver's `overlayOpacity` option
   * should be 1 or the page is dimmed twice.
   */
  overlayColor: string;
}

/** Opacity of the overlay behind a tour. */
const OVERLAY_OPACITY = 0.6;

/**
 * Derives the popover and overlay colors of a tour from `theme`, so that a
 * tour follows the active color mode. Reads the palette only and never
 * touches the DOM.
 */
export function tourPopoverStyles(theme: Theme): TourPopoverStyles {
  const { palette } = theme;

  return {
    popoverBackground: palette.background.paper,
    popoverBorder: palette.divider,
    popoverTitleColor: palette.text.primary,
    popoverDescriptionColor: palette.text.secondary,
    footerBorder: palette.divider,
    primaryButtonBackground: palette.primary.main,
    primaryButtonColor: palette.primary.contrastText,
    primaryButtonBorder: palette.primary.main,
    secondaryButtonColor: palette.text.secondary,
    progressTextColor: palette.text.secondary,
    overlayColor: alpha(palette.common.black, OVERLAY_OPACITY),
  };
}
