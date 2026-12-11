import { alpha } from '@mui/material/styles';
import { describe, expect, it } from 'vitest';
import { createAppTheme } from '../theme';
import { tourPopoverStyles, type TourPopoverStyles } from '../tours/tourTheme';

const lightTheme = createAppTheme('light', 'base');
const darkTheme = createAppTheme('dark', 'base');

/** Fields whose text sits directly on the popover surface. */
const POPOVER_TEXT_FIELDS = [
  'popoverTitleColor',
  'popoverDescriptionColor',
  'secondaryButtonColor',
  'progressTextColor',
] as const satisfies readonly (keyof TourPopoverStyles)[];

/** True for white in any of the spellings CSS allows, e.g. `#fff` or `white`. */
function isWhite(color: string): boolean {
  const normalized = color.toLowerCase().replace(/\s+/g, '');
  return ['white', '#fff', '#ffffff', 'rgb(255,255,255)'].includes(normalized);
}

describe('tourPopoverStyles', () => {
  describe.each([
    ['light', lightTheme],
    ['dark', darkTheme],
  ] as const)('with the %s theme', (_mode, theme) => {
    it('maps every field to its palette entry', () => {
      const { palette } = theme;

      expect(tourPopoverStyles(theme)).toEqual({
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
        overlayColor: alpha(palette.common.black, 0.6),
      });
    });

    it.each(POPOVER_TEXT_FIELDS)('keeps %s apart from the popover background', (field) => {
      const styles = tourPopoverStyles(theme);

      expect(styles[field]).not.toBe(styles.popoverBackground);
    });

    it('keeps the primary button label apart from the button background', () => {
      const styles = tourPopoverStyles(theme);

      expect(styles.primaryButtonColor).not.toBe(styles.primaryButtonBackground);
    });
  });

  it('does not paint the dark popover white like the driver.js default', () => {
    const { popoverBackground } = tourPopoverStyles(darkTheme);

    expect(isWhite(popoverBackground), popoverBackground).toBe(false);
  });

  it('returns different colors for the light and the dark theme', () => {
    expect(tourPopoverStyles(lightTheme)).not.toEqual(tourPopoverStyles(darkTheme));
  });
});
