import { StrictMode, type ReactNode } from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Link, MemoryRouter, Route, Routes } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { driver } from 'driver.js';
import type { Config, Driver, PopoverDOM } from 'driver.js';
import { GuidedTourProvider, useGuidedTours } from '../tours/GuidedTourProvider';
import { ConfigContext } from '../context/ConfigContext';
import type { ConfigState } from '../context/ConfigContext';
import { createMockConfig } from '../__mocks__/config';
import { createAppTheme } from '../theme/index';
import { getSeenTourVersion, markTourSeen, setToursEnabled as storeToursEnabled, TOURS_ENABLED_KEY } from '../tours/tourStorage';
import { tourList, type TourDefinition } from '../tours/tourRegistry';
import { tourPopoverStyles } from '../tours/tourTheme';
import { getTranslator, translations } from '../i18n';
import type { DockListItem } from '../domain';
import { logger } from '../utils/logger';

// No popover is ever shown: every test inspects what the provider hands over.
vi.mock('driver.js', () => ({ driver: vi.fn() }));

// The shipped baseline tour starts with two centered stops; its sidebar
// targets are not on these pages. A second tour with highlighted elements
// shows how missing ones are handled.
// The shipped account import tour is due on /repositories as well, and its
// anchor is not on these pages either. It is left out here so that the tour
// of this suite is the one the provider starts on that route; the registry
// and the provider are covered by their own suites.
vi.mock('../tours/tourRegistry', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../tours/tourRegistry')>();
  return {
    ...actual,
    tourList: [
      ...actual.tourList.filter((tour) => tour.route !== '/repositories'),
      {
        id: 'tour-targets',
        version: 2,
        route: '/repositories',
        steps: [
          { target: '[data-tour="missing"]', titleKey: 'navDashboard', descriptionKey: 'appTagline' },
          { target: '[data-tour="present"]', titleKey: 'navDashboard', descriptionKey: 'appTagline' },
        ],
      },
    ],
  };
});

interface DriverSpy {
  config: Config | undefined;
  drive: ReturnType<typeof vi.fn>;
  destroy: ReturnType<typeof vi.fn>;
}

/** Every instance the mocked driver.js was asked for, in order. */
const drivers: DriverSpy[] = [];
let driveFails = false;

/** A Storage backed by a Map, so the suite does not depend on the environment's localStorage. */
function installStorage() {
  const entries = new Map<string, string>();
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => entries.get(key) ?? null,
    setItem: (key: string, value: string) => {
      entries.set(key, String(value));
    },
    removeItem: (key: string) => {
      entries.delete(key);
    },
  });
}

beforeEach(() => {
  drivers.length = 0;
  driveFails = false;
  installStorage();
  vi.mocked(driver).mockReset();
  vi.mocked(driver).mockImplementation((config) => {
    const instance: DriverSpy = {
      config,
      drive: driveFails
        ? vi.fn(() => {
            throw new Error('drive failed');
          })
        : vi.fn(),
      destroy: vi.fn(),
    };
    drivers.push(instance);
    return instance as unknown as Driver;
  });
});

const theme = createAppTheme('dark', 'base');
const colors = tourPopoverStyles(theme);
/** The real Chinese translator: its texts differ from the defaults of driver.js. */
const t = getTranslator('zh');

function dock(): DockListItem {
  return {
    id: 'dock-1',
    name: 'Main',
    root_path: '/srv/repos',
    naming_strategy: 'mirror',
    default_proxy: null,
    default_sync_frequency: null,
    scheduler_enabled: true,
    created_at: '',
    total_size: 0,
  };
}

/** The pages of the application, reduced to what the tours look at. */
function pages(showTarget: boolean) {
  const navigation = (
    <nav>
      <Link to="/dashboard">to dashboard</Link>
      <Link to="/repositories">to repositories</Link>
      <Link to="/settings">to settings</Link>
    </nav>
  );
  return (
    <Routes>
      <Route path="/dashboard" element={navigation} />
      <Route
        path="/repositories"
        element={
          <>
            {navigation}
            {showTarget && <div data-tour="present" />}
          </>
        }
      />
      <Route path="/settings" element={navigation} />
    </Routes>
  );
}

interface HarnessProps {
  route?: string;
  suspend?: boolean;
  children: ReactNode;
}

/** The provider inside a router, a theme and a configuration with one dock. */
function Harness({ route = '/dashboard', suspend = false, children }: HarnessProps) {
  const config = { ...createMockConfig({ docks: [dock()] }), t } as unknown as ConfigState;
  return (
    <MemoryRouter initialEntries={[route]}>
      <ConfigContext.Provider value={config}>
        <ThemeProvider theme={theme}>
          <GuidedTourProvider suspend={suspend}>{children}</GuidedTourProvider>
        </ThemeProvider>
      </ConfigContext.Provider>
    </MemoryRouter>
  );
}

/** Reaches the context of the tours through buttons, as the application does. */
function TourControls({ tourId }: { tourId: string }) {
  const { startTour, toursEnabled, setToursEnabled } = useGuidedTours();
  return (
    <>
      <button onClick={() => startTour(tourId)}>start {tourId}</button>
      <button onClick={() => setToursEnabled(!toursEnabled)}>toggle tours</button>
      <output>tours {toursEnabled ? 'on' : 'off'}</output>
    </>
  );
}

/** Lets pending timers fire, to observe that nothing starts. */
async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 30));
  });
}

/** Builds the popover the way driver.js does, without showing it. */
function createPopover(): PopoverDOM {
  function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string): HTMLElementTagNameMap[K] {
    const node = document.createElement(tag);
    node.className = className;
    return node;
  }
  return {
    wrapper: element('div', 'driver-popover'),
    arrow: element('div', 'driver-popover-arrow'),
    title: element('header', 'driver-popover-title'),
    description: element('div', 'driver-popover-description'),
    footer: element('footer', 'driver-popover-footer'),
    progress: element('span', 'driver-popover-progress-text'),
    previousButton: element('button', 'driver-popover-prev-btn'),
    nextButton: element('button', 'driver-popover-next-btn'),
    closeButton: element('button', 'driver-popover-close-btn'),
    footerButtons: element('span', 'driver-popover-navigation-btns'),
  };
}

/** Reads a declaration back from a style, the way jsdom stores it. */
function stored(property: string, value: string): string {
  const probe = document.createElement('div');
  probe.style.setProperty(property, value);
  return probe.style.getPropertyValue(property);
}

describe('GuidedTourProvider', () => {
  describe('automatic tours', () => {
    it('starts the due tour once, records it as seen and stays quiet for the rest of the session', async () => {
      const user = userEvent.setup();
      render(<Harness>{pages(true)}</Harness>);

      await waitFor(() => expect(drivers).toHaveLength(1));
      const [example] = tourList;
      // The baseline tour only has its centered stops on this harness page
      // (the sidebar targets are not rendered here), so two steps show.
      expect(drivers[0].config?.steps).toEqual([
        {
          element: undefined,
          popover: {
            title: translations.zh.tourBaselineStep1Title,
            description: translations.zh.tourBaselineStep1Description,
            progressText: '第 1 步，共 2 步',
          },
        },
        {
          element: undefined,
          popover: {
            title: translations.zh.tourBaselineStep6Title,
            description: translations.zh.tourBaselineStep6Description,
            progressText: '第 2 步，共 2 步',
          },
        },
      ]);
      expect(drivers[0].drive).toHaveBeenCalledTimes(1);
      expect(getSeenTourVersion(example.id)).toBe(example.version);

      // Leaving the page closes the tour. Neither coming back nor another
      // tour that is due later starts a second automatic tour.
      await user.click(screen.getByRole('link', { name: 'to repositories' }));
      await settle();
      expect(drivers[0].destroy).toHaveBeenCalledTimes(1);
      expect(getSeenTourVersion('tour-targets')).toBe(0);

      await user.click(screen.getByRole('link', { name: 'to dashboard' }));
      await settle();
      expect(drivers).toHaveLength(1);
    });

    it('starts the tour once when effects run twice, as they do in development', async () => {
      render(
        <StrictMode>
          <Harness>{pages(true)}</Harness>
        </StrictMode>,
      );

      await waitFor(() => expect(drivers).toHaveLength(1));
      await settle();
      expect(drivers).toHaveLength(1);
      expect(drivers[0].drive).toHaveBeenCalledTimes(1);
      expect(drivers[0].destroy).not.toHaveBeenCalled();
    });

    it('starts nothing while suspended and starts once the suspension ends', async () => {
      const { rerender } = render(<Harness suspend>{pages(true)}</Harness>);
      await settle();
      expect(driver).not.toHaveBeenCalled();

      rerender(<Harness>{pages(true)}</Harness>);
      await waitFor(() => expect(drivers).toHaveLength(1));
      expect(drivers[0].drive).toHaveBeenCalledTimes(1);
    });

    it('closes the tour on screen when the provider is suspended', async () => {
      const { rerender } = render(<Harness>{pages(true)}</Harness>);
      await waitFor(() => expect(drivers).toHaveLength(1));

      rerender(<Harness suspend>{pages(true)}</Harness>);
      expect(drivers[0].destroy).toHaveBeenCalledTimes(1);
    });

    it('skips the steps whose element is not on the page', async () => {
      render(<Harness route="/repositories">{pages(true)}</Harness>);

      await waitFor(() => expect(drivers).toHaveLength(1));
      expect(drivers[0].config?.steps?.map((step) => step.element)).toEqual(['[data-tour="present"]']);
      expect(drivers[0].config?.steps?.[0].popover?.progressText).toBe('第 1 步，共 1 步');
    });

    it('starts nothing, and records nothing, when no element of the tour is on the page', async () => {
      const user = userEvent.setup();
      const { rerender } = render(<Harness route="/repositories">{pages(false)}</Harness>);
      await settle();
      expect(driver).not.toHaveBeenCalled();
      expect(getSeenTourVersion('tour-targets')).toBe(0);

      // The tour is still due once its element exists. The way back leads
      // through a page where no tour is due.
      rerender(<Harness route="/repositories">{pages(true)}</Harness>);
      await user.click(screen.getByRole('link', { name: 'to settings' }));
      await user.click(screen.getByRole('link', { name: 'to repositories' }));
      await waitFor(() => expect(drivers).toHaveLength(1));
      expect(drivers[0].config?.steps?.map((step) => step.element)).toEqual(['[data-tour="present"]']);
      expect(getSeenTourVersion('tour-targets')).toBe(2);
    });

    it('tries the next due tour when the first due tour has no anchors on the page', async () => {
      // Two tours are due on the same route: the first has no anchors on the
      // page, the second has one. The provider tries each in order and starts
      // the first one whose anchors exist.
      const missingTour: TourDefinition = {
        id: 'tour-missing-anchors',
        version: 1,
        route: '/repositories',
        steps: [{ target: '[data-tour="missing"]', titleKey: 'navDashboard', descriptionKey: 'appTagline' }],
      };
      const presentTour: TourDefinition = {
        id: 'tour-present-anchors',
        version: 1,
        route: '/repositories',
        steps: [{ target: '[data-tour="present"]', titleKey: 'navDashboard', descriptionKey: 'appTagline' }],
      };
      // Both tours are due on /repositories. The missing-anchors tour comes
      // first in list order but its anchor is never on the page; the
      // present-anchors tour comes second and its anchor exists.
      const targetsIndex = tourList.findIndex((tour) => tour.id === 'tour-targets');
      const targetsTour = tourList.splice(targetsIndex, 1)[0];
      tourList.push(missingTour, presentTour);

      try {
        const user = userEvent.setup();
        render(<Harness route="/repositories">{pages(true)}</Harness>);
        await waitFor(() => expect(drivers).toHaveLength(1));
        // The missing-anchors tour was skipped (nothing to show), and the
        // present-anchors tour was started instead.
        expect(drivers[0].config?.steps?.map((step) => step.element)).toEqual(['[data-tour="present"]']);
        expect(getSeenTourVersion('tour-missing-anchors')).toBe(0);
        expect(getSeenTourVersion('tour-present-anchors')).toBe(1);

        // Clean up: navigate away so the tour is closed.
        await user.click(screen.getByRole('link', { name: 'to settings' }));
      } finally {
        const maIndex = tourList.findIndex((tour) => tour.id === 'tour-missing-anchors');
        if (maIndex !== -1) tourList.splice(maIndex, 1);
        const paIndex = tourList.findIndex((tour) => tour.id === 'tour-present-anchors');
        if (paIndex !== -1) tourList.splice(paIndex, 1);
        tourList.push(targetsTour);
      }
    });

    it('starts nothing while tours are turned off, and starts once they are turned back on', async () => {
      const user = userEvent.setup();
      storeToursEnabled(false);
      render(
        <Harness>
          {pages(true)}
          <TourControls tourId="tour-baseline" />
        </Harness>,
      );
      await settle();
      expect(driver).not.toHaveBeenCalled();
      expect(screen.getByText('tours off')).toBeInTheDocument();

      await user.click(screen.getByRole('button', { name: 'toggle tours' }));
      await waitFor(() => expect(drivers).toHaveLength(1));
      expect(localStorage.getItem(TOURS_ENABLED_KEY)).toBe('true');
    });

    it('closes the tour on screen when tours are turned off', async () => {
      const user = userEvent.setup();
      render(
        <Harness>
          {pages(true)}
          <TourControls tourId="tour-baseline" />
        </Harness>,
      );
      await waitFor(() => expect(drivers).toHaveLength(1));

      await user.click(screen.getByRole('button', { name: 'toggle tours' }));
      expect(drivers[0].destroy).toHaveBeenCalledTimes(1);
      expect(localStorage.getItem(TOURS_ENABLED_KEY)).toBe('false');
    });
  });

  describe('anchor readiness events', () => {
    /** Dispatches the event a page sends once its tour anchors are on screen. */
    function announceAnchors() {
      act(() => {
        window.dispatchEvent(new CustomEvent('repoharbor-tour-anchors-ready'));
      });
    }

    it('starts a fully targeted tour once its anchors appear, without a route change', async () => {
      const { rerender } = render(<Harness route="/repositories">{pages(false)}</Harness>);
      await settle();
      // The tour is due, but every one of its steps targets an element that
      // is missing, so it stays pending and nothing is recorded as seen.
      expect(driver).not.toHaveBeenCalled();
      expect(getSeenTourVersion('tour-targets')).toBe(0);

      // The anchors arrive the way a page's data landing mounts them; the
      // route has not changed, so the provider is told through the event.
      rerender(<Harness route="/repositories">{pages(true)}</Harness>);
      await settle();
      expect(driver).not.toHaveBeenCalled();

      announceAnchors();
      await waitFor(() => expect(drivers).toHaveLength(1));
      expect(drivers[0].config?.steps?.map((step) => step.element)).toEqual(['[data-tour="present"]']);
      expect(drivers[0].drive).toHaveBeenCalledTimes(1);
      expect(getSeenTourVersion('tour-targets')).toBe(2);

      // The event is idempotent: a second dispatch starts nothing new.
      announceAnchors();
      await settle();
      expect(drivers).toHaveLength(1);
    });

    it('starts nothing from the event for a tour already seen', async () => {
      markTourSeen('tour-targets', 2);
      render(<Harness route="/repositories">{pages(true)}</Harness>);
      await settle();

      announceAnchors();
      await settle();
      expect(driver).not.toHaveBeenCalled();
      expect(getSeenTourVersion('tour-targets')).toBe(2);
    });

    it('starts nothing from the event while tours are turned off', async () => {
      storeToursEnabled(false);
      render(<Harness route="/repositories">{pages(true)}</Harness>);
      await settle();

      announceAnchors();
      await settle();
      expect(driver).not.toHaveBeenCalled();
      expect(localStorage.getItem(TOURS_ENABLED_KEY)).toBe('false');
    });
  });

  describe('startTour', () => {
    it('starts the tour with the given id, even while suspended, and records it as seen', async () => {
      const user = userEvent.setup();
      render(
        <Harness route="/settings" suspend>
          {pages(true)}
          <TourControls tourId="tour-baseline" />
        </Harness>,
      );
      await settle();
      expect(driver).not.toHaveBeenCalled();

      await user.click(screen.getByRole('button', { name: 'start tour-baseline' }));
      expect(drivers).toHaveLength(1);
      expect(drivers[0].config?.steps).toHaveLength(2);
      expect(drivers[0].drive).toHaveBeenCalledTimes(1);
      expect(getSeenTourVersion('tour-baseline')).toBe(1);    });

    it('shows nothing for an unknown id or a tour without an element on the page', async () => {
      const user = userEvent.setup();
      render(
        <Harness route="/settings">
          {pages(true)}
          <TourControls tourId="tour-unknown" />
          <TourControls tourId="tour-targets" />
        </Harness>,
      );
      await settle();

      await user.click(screen.getByRole('button', { name: 'start tour-unknown' }));
      await user.click(screen.getByRole('button', { name: 'start tour-targets' }));
      expect(driver).not.toHaveBeenCalled();
      expect(getSeenTourVersion('tour-targets')).toBe(0);
    });

    it('replaces the tour on screen', async () => {
      const user = userEvent.setup();
      render(
        <Harness route="/settings">
          {pages(true)}
          <TourControls tourId="tour-baseline" />
        </Harness>,
      );

      await user.click(screen.getByRole('button', { name: 'start tour-baseline' }));
      await user.click(screen.getByRole('button', { name: 'start tour-baseline' }));
      expect(drivers).toHaveLength(2);
      expect(drivers[0].destroy).toHaveBeenCalledTimes(1);
    });
  });

  describe('popover', () => {
    it('passes the translated texts and the overlay color, with no second dimming', async () => {
      render(<Harness>{pages(true)}</Harness>);
      await waitFor(() => expect(drivers).toHaveLength(1));

      expect(drivers[0].config).toMatchObject({
        showProgress: true,
        prevBtnText: translations.zh.tourPrevious,
        nextBtnText: translations.zh.tourNext,
        doneBtnText: translations.zh.tourDone,
        overlayColor: colors.overlayColor,
        overlayOpacity: 1,
      });
    });

    it('paints every part of the popover with the colors of the theme', async () => {
      render(<Harness>{pages(true)}</Harness>);
      await waitFor(() => expect(drivers).toHaveLength(1));

      const config = drivers[0].config;
      const popover = createPopover();
      config?.onPopoverRender?.(popover, { config: config ?? {}, state: {}, driver: {} as Driver, index: 0 });

      const { wrapper, title, description, footer, progress, previousButton, nextButton, closeButton, footerButtons } =
        popover;
      expect(wrapper.style.backgroundColor).toBe(stored('background-color', colors.popoverBackground));
      expect(wrapper.style.border).toBe(stored('border', `1px solid ${colors.popoverBorder}`));
      expect(wrapper.style.getPropertyValue('--tour-popover-background')).toBe(colors.popoverBackground);
      expect(title.style.color).toBe(stored('color', colors.popoverTitleColor));
      expect(description.style.color).toBe(stored('color', colors.popoverDescriptionColor));
      expect(footer.style.borderTop).toBe(stored('border-top', `1px solid ${colors.footerBorder}`));
      expect(progress.style.color).toBe(stored('color', colors.progressTextColor));
      expect(previousButton.style.color).toBe(stored('color', colors.secondaryButtonColor));
      expect(nextButton.style.backgroundColor).toBe(stored('background-color', colors.primaryButtonBackground));
      expect(nextButton.style.borderColor).toBe(stored('border-color', colors.primaryButtonBorder));
      expect(nextButton.style.color).toBe(stored('color', colors.primaryButtonColor));
      expect(closeButton.style.color).toBe(stored('color', colors.popoverTitleColor));
      expect(closeButton.getAttribute('aria-label')).toBe(translations.zh.tourClose);
      expect(footerButtons.style.textShadow).toBe('none');
      expect(previousButton.style.textShadow).toBe('none');
      expect(nextButton.style.textShadow).toBe('none');
    });

    it('keeps the arrow a triangle and the colors it with the popover', async () => {
      render(<Harness>{pages(true)}</Harness>);
      await waitFor(() => expect(drivers).toHaveLength(1));

      const config = drivers[0].config;
      const popover = createPopover();
      config?.onPopoverRender?.(popover, { config: config ?? {}, state: {}, driver: {} as Driver, index: 0 });

      // An inline `border-color` would also color the three sides that
      // driver.js keeps transparent, and turn the arrow into a square.
      expect(popover.arrow.style.borderColor).toBe('');
      expect(popover.wrapper.style.getPropertyValue('--tour-popover-background')).toBe(colors.popoverBackground);

      const selectors = [...document.styleSheets].flatMap((sheet) =>
        Array.from(sheet.cssRules).map((rule) => (rule as CSSStyleRule).selectorText),
      );
      expect(selectors).toContain('.driver-popover .driver-popover-arrow');
      expect(selectors).toContain('.driver-popover .driver-popover-arrow-side-left');
    });

    it('ships the tour texts in both languages', () => {
      const buttons = ['tourPrevious', 'tourNext', 'tourDone', 'tourClose'] as const;
      expect(buttons.map((key) => translations.en[key])).toEqual(['Previous', 'Next', 'Done', 'Close']);
      expect(buttons.map((key) => translations.zh[key])).toEqual(['上一步', '下一步', '完成', '关闭']);
      expect(translations.en.tourProgress).toBe('Step {current} of {total}');
      expect(translations.zh.tourProgress).toBe('第 {current} 步，共 {total} 步');
    });
  });

  describe('lifecycle', () => {
    it('closes the tour on screen when the application unmounts, even if driver.js fails to', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
      const { unmount } = render(<Harness>{pages(true)}</Harness>);
      await waitFor(() => expect(drivers).toHaveLength(1));
      drivers[0].destroy.mockImplementation(() => {
        throw new Error('destroy failed');
      });

      expect(() => unmount()).not.toThrow();
      expect(drivers[0].destroy).toHaveBeenCalledTimes(1);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });

    it('closes a tour that driver.js failed to start and leaves it due', async () => {
      const warn = vi.spyOn(logger, 'warn').mockImplementation(() => undefined);
      driveFails = true;
      render(<Harness>{pages(true)}</Harness>);

      await waitFor(() => expect(drivers).toHaveLength(1));
      expect(drivers[0].destroy).toHaveBeenCalledTimes(1);
      expect(getSeenTourVersion('tour-baseline')).toBe(0);
      expect(warn).toHaveBeenCalledTimes(1);
      warn.mockRestore();
    });
  });

  it('fails loudly outside the provider', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => render(<TourControls tourId="tour-baseline" />)).toThrow(
      'useGuidedTours must be used within GuidedTourProvider',
    );
    error.mockRestore();
  });
});
