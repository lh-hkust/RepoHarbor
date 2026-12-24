import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { useLocation } from 'react-router-dom';
import { GlobalStyles } from '@mui/material';
import { alpha, useTheme } from '@mui/material/styles';
import type { Theme } from '@mui/material/styles';
import { driver } from 'driver.js';
import type { DriveStep, Driver, PopoverDOM } from 'driver.js';
import 'driver.js/dist/driver.css';
import { useConfig } from '../context/ConfigContext';
import type { TranslationKey } from '../i18n';
import { logger } from '../utils/logger';
import { selectDueTours, stepsWithExistingTargets, tourList } from './tourRegistry';
import type { TourStep } from './tourRegistry';
import {
  areToursEnabled,
  getSeenTourVersion,
  markTourSeen,
  setToursEnabled as persistToursEnabled,
} from './tourStorage';
import { tourPopoverStyles } from './tourTheme';
import type { TourPopoverStyles } from './tourTheme';

/**
 * Shows the tours of `tourRegistry` with driver.js.
 *
 * The provider watches the route. When a tour is due there (see
 * `selectDueTour`) it starts that tour automatically: at most once per
 * session, and never while `suspend` is set. A page whose tour anchors
 * appear only after its data has landed dispatches the
 * `repoharbor-tour-anchors-ready` window event, which re-runs the same
 * due-tour check for the current route instead of waiting for the next
 * route change. `startTour` starts a tour on request. Either way the tour
 * is recorded as seen the moment it is on screen, so one that is closed
 * early is not offered again.
 */

export interface GuidedTourContextValue {
  /**
   * Starts the tour with the given id on the current page. Returns whether it
   * was shown: an unknown id, or a tour none of whose elements is on the
   * page, shows nothing and leaves the tour due.
   */
  startTour: (id: string) => boolean;
  /** False once the user turned all automatic tours off. */
  toursEnabled: boolean;
  /** Turns all automatic tours on or off; turning them off closes the tour on screen. */
  setToursEnabled: (enabled: boolean) => void;
}

export const GuidedTourContext = createContext<GuidedTourContextValue | null>(null);

export function useGuidedTours(): GuidedTourContextValue {
  const context = useContext(GuidedTourContext);
  if (!context) throw new Error('useGuidedTours must be used within GuidedTourProvider');
  return context;
}

export interface GuidedTourProviderProps {
  /** While true no tour starts automatically; `startTour` still works. */
  suspend?: boolean;
  children: ReactNode;
}

type Translate = (key: TranslationKey) => string;

/** Colors of a tour, taken from the theme when the tour starts. */
interface TourColors extends TourPopoverStyles {
  /** Background of a footer button under the pointer. */
  buttonHoverBackground: string;
}

function tourColors(theme: Theme): TourColors {
  return {
    ...tourPopoverStyles(theme),
    buttonHoverBackground: alpha(theme.palette.text.primary, theme.palette.action.hoverOpacity),
  };
}

/**
 * Styles of the popover that an inline style cannot express.
 *
 * driver.js paints its popover from a stylesheet with fixed light colors.
 * `paintPopover` writes the colors of the active theme onto the popover,
 * mostly as inline styles and otherwise as the custom properties that these
 * rules read.
 */
const POPOVER_RULES = {
  // The arrow is the one visible border of a square whose other three borders
  // driver.js makes transparent. An inline `border-color` would color those
  // as well and turn the arrow into a square, so the color is read from the
  // popover instead. The transparent sides are restated with a higher
  // specificity; the rule above would otherwise paint that square.
  '.driver-popover .driver-popover-arrow': {
    borderColor: 'var(--tour-popover-background, #fff)',
  },
  '.driver-popover .driver-popover-arrow-side-left': {
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    borderTopColor: 'transparent',
  },
  '.driver-popover .driver-popover-arrow-side-right': {
    borderLeftColor: 'transparent',
    borderBottomColor: 'transparent',
    borderTopColor: 'transparent',
  },
  '.driver-popover .driver-popover-arrow-side-top': {
    borderRightColor: 'transparent',
    borderBottomColor: 'transparent',
    borderLeftColor: 'transparent',
  },
  '.driver-popover .driver-popover-arrow-side-bottom': {
    borderLeftColor: 'transparent',
    borderTopColor: 'transparent',
    borderRightColor: 'transparent',
  },
  // The footer buttons of driver.js highlight themselves with a fixed light
  // gray: unreadable behind light text, and hidden behind the background the
  // next button is given inline.
  '.driver-popover-footer .driver-popover-prev-btn:hover, .driver-popover-footer .driver-popover-prev-btn:focus': {
    backgroundColor: 'var(--tour-button-hover-background, #f7f7f7)',
  },
  '.driver-popover-footer .driver-popover-next-btn:hover, .driver-popover-footer .driver-popover-next-btn:focus': {
    filter: 'brightness(1.1)',
  },
};

/** Applies the theme colors to the popover driver.js has just rendered. */
function paintPopover(popover: PopoverDOM, colors: TourColors, closeLabel: string): void {
  const { wrapper, title, description, footer, progress, previousButton, nextButton, closeButton, footerButtons } =
    popover;

  wrapper.style.backgroundColor = colors.popoverBackground;
  wrapper.style.border = `1px solid ${colors.popoverBorder}`;
  // Read by `POPOVER_RULES`, which match the popover itself and its children.
  wrapper.style.setProperty('--tour-popover-background', colors.popoverBackground);
  wrapper.style.setProperty('--tour-button-hover-background', colors.buttonHoverBackground);

  title.style.color = colors.popoverTitleColor;
  description.style.color = colors.popoverDescriptionColor;

  footer.style.borderTop = `1px solid ${colors.footerBorder}`;
  footer.style.paddingTop = '10px';
  progress.style.color = colors.progressTextColor;

  previousButton.style.color = colors.secondaryButtonColor;
  nextButton.style.backgroundColor = colors.primaryButtonBackground;
  nextButton.style.borderColor = colors.primaryButtonBorder;
  nextButton.style.color = colors.primaryButtonColor;
  closeButton.style.color = colors.popoverTitleColor;
  // driver.js labels its close button in English only.
  closeButton.setAttribute('aria-label', closeLabel);

  // driver.js gives the footer buttons a white text shadow, which blurs the
  // labels on a dark popover. It is declared on the buttons themselves, so it
  // has to be removed there and not only on their container.
  footerButtons.style.textShadow = 'none';
  previousButton.style.textShadow = 'none';
  nextButton.style.textShadow = 'none';
}

/** Turns tour steps into driver.js steps with their texts resolved. */
function toDriveSteps(steps: TourStep[], t: Translate): DriveStep[] {
  const total = String(steps.length);
  return steps.map((step, index) => ({
    // Without a target driver.js centers the popover over the page.
    element: step.target,
    popover: {
      // driver.js renders these as HTML; they come from the translations of
      // the application, and a mistyped key shows up as the key itself.
      title: t(step.titleKey as TranslationKey),
      description: t(step.descriptionKey as TranslationKey),
      progressText: t('tourProgress')
        .replace('{current}', String(index + 1))
        .replace('{total}', total),
    },
  }));
}

export function GuidedTourProvider({ suspend = false, children }: GuidedTourProviderProps) {
  const { docks, t } = useConfig();
  const theme = useTheme();
  const { pathname } = useLocation();

  const [toursEnabled, updateToursEnabled] = useState<boolean>(areToursEnabled);
  /** Driver instance of the tour on screen, if any. */
  const activeTour = useRef<Driver | null>(null);
  /** True once a tour was started automatically in this session. */
  const startedAutomatically = useRef(false);
  const hasDocks = docks.length > 0;

  /** Closes the tour on screen, if any. driver.js must never break the page. */
  const closeActiveTour = useCallback(() => {
    const instance = activeTour.current;
    if (!instance) return;
    activeTour.current = null;
    try {
      instance.destroy();
    } catch (error) {
      logger.warn('tours: failed to close the active tour', error);
    }
  }, []);

  const startTour = useCallback(
    (id: string): boolean => {
      const tour = tourList.find((candidate) => candidate.id === id);
      // Elements that are not on the page yet are left out, so a tour that
      // has nothing to show stays due and is not recorded as seen.
      const steps = tour ? stepsWithExistingTargets(tour.steps) : [];
      if (!tour || steps.length === 0) return false;

      closeActiveTour();
      const colors = tourColors(theme);
      const instance = driver({
        steps: toDriveSteps(steps, t),
        showProgress: true,
        prevBtnText: t('tourPrevious'),
        nextBtnText: t('tourNext'),
        doneBtnText: t('tourDone'),
        // The color already carries its transparency; the default opacity
        // would dim the page a second time.
        overlayColor: colors.overlayColor,
        overlayOpacity: 1,
        allowClose: true,
        // driver.js builds a new popover for every step.
        onPopoverRender: (popover) => paintPopover(popover, colors, t('tourClose')),
        // Also called when the user closes the tour.
        onDestroyed: () => {
          activeTour.current = null;
        },
      });
      activeTour.current = instance;
      try {
        instance.drive();
      } catch (error) {
        // Left half-initialized, driver.js keeps every element of the page
        // inert, so the instance is closed again.
        logger.warn('tours: failed to start tour', tour.id, error);
        closeActiveTour();
        return false;
      }
      // Recorded as soon as the tour is on screen: closing it early counts.
      markTourSeen(tour.id, tour.version);
      return true;
    },
    [t, theme, closeActiveTour],
  );

  const setToursEnabled = useCallback(
    (enabled: boolean) => {
      persistToursEnabled(enabled);
      updateToursEnabled(enabled);
      if (!enabled) closeActiveTour();
    },
    [closeActiveTour],
  );

  const context = useMemo(
    () => ({ startTour, toursEnabled, setToursEnabled }),
    [startTour, toursEnabled, setToursEnabled],
  );

  /**
   * Runs the due-tour check for the current route and starts the first tour
   * whose anchors are on the page, if any. Every automatic start goes through
   * here: the route change effect below, and the anchors-ready event listener
   * after it.
   *
   * Several tours may be due on the same route. Each is tried in list order
   * and the first one whose steps have at least one target on the page is
   * started; a tour whose anchors are not yet mounted is skipped without
   * blocking the rest.
   */
  const startDueTour = useCallback(() => {
    if (suspend || !toursEnabled || startedAutomatically.current) return;
    const dueTours = selectDueTours(tourList, pathname, getSeenTourVersion, toursEnabled, { hasDocks });
    for (const tour of dueTours) {
      if (startTour(tour.id)) {
        startedAutomatically.current = true;
        return;
      }
    }
  }, [pathname, suspend, hasDocks, toursEnabled, startTour]);

  useEffect(() => {
    // Started a moment later, when the page has settled: the elements of the
    // tour are looked up then, and the development-only double run of this
    // effect cancels its first request before anything is shown.
    const timer = window.setTimeout(startDueTour, 0);
    return () => window.clearTimeout(timer);
  }, [startDueTour]);

  // A page whose tour anchors appear only after its data has landed — the
  // storage statistics page spends its first moments on a loading spinner —
  // or an element that comes up on its own, like the dock bar, dispatches
  // this event: the due-tour check is re-run for the current route at once,
  // instead of waiting for the next route change. The event is idempotent:
  // nothing starts unless a tour is due and its elements are on screen, and
  // one already seen, or tours turned off, stay exactly that way.
  useEffect(() => {
    window.addEventListener('repoharbor-tour-anchors-ready', startDueTour);
    return () => window.removeEventListener('repoharbor-tour-anchors-ready', startDueTour);
  }, [startDueTour]);

  // A tour highlights elements of the page it was started on: it is closed
  // when the user navigates away, and when the application unmounts.
  useEffect(() => () => closeActiveTour(), [pathname, closeActiveTour]);

  // The setup wizard is a dialog that a tour on screen would float above.
  useEffect(() => {
    if (suspend) closeActiveTour();
  }, [suspend, closeActiveTour]);

  return (
    <>
      <GlobalStyles styles={POPOVER_RULES} />
      <GuidedTourContext.Provider value={context}>{children}</GuidedTourContext.Provider>
    </>
  );
}
