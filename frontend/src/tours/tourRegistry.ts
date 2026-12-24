/**
 * Definitions and selection rules for versioned feature tours.
 *
 * A tour is offered automatically at most once per version: it is due when
 * tours are enabled, the user is on its `route`, its `version` is strictly
 * higher than the one already seen (see `tourStorage`) and its optional
 * `when()` allows it. Everything here is pure; the UI layer owns rendering
 * and marking tours as seen.
 */

/** One highlighted stop of a tour. */
export interface TourStep {
  /**
   * CSS selector of the element to highlight, e.g. `[data-tour="nav-docks"]`.
   * Omit for a centered overlay.
   */
  target?: string;
  /** i18n key of the step title. */
  titleKey: string;
  /** i18n key of the step description. */
  descriptionKey: string;
}

/** Facts about the current application state that a tour's `when()` can test. */
export interface TourContext {
  /** True when at least one dock exists. */
  hasDocks: boolean;
  [key: string]: unknown;
}

/** A versioned, self-contained guided tour. */
export interface TourDefinition {
  /** Stable identifier that also names the stored "seen" record. */
  id: string;
  /** Bump to offer the tour again to users who already saw it. */
  version: number;
  /** Exact pathname the user must be on for the tour to start. */
  route: string;
  /** Additional eligibility check, evaluated with the current context. */
  when?: (ctx: TourContext) => boolean;
  /** Stops of the tour in presentation order. */
  steps: TourStep[];
}

/**
 * Every tour the application knows. The baseline tour is the first-use
 * onboarding: one centered welcome that ties the four core concepts
 * together, then one stop per sidebar entry, then a pointer to where the
 * tour can be replayed.
 */
export const tourList: TourDefinition[] = [
  {
    id: 'tour-baseline',
    version: 1,
    route: '/dashboard',
    steps: [
      {
        titleKey: 'tourBaselineStep1Title',
        descriptionKey: 'tourBaselineStep1Description',
      },
      {
        target: '[data-tour="nav-docks"]',
        titleKey: 'tourBaselineStep2Title',
        descriptionKey: 'tourBaselineStep2Description',
      },
      {
        target: '[data-tour="nav-repositories"]',
        titleKey: 'tourBaselineStep3Title',
        descriptionKey: 'tourBaselineStep3Description',
      },
      {
        target: '[data-tour="nav-sync-items"]',
        titleKey: 'tourBaselineStep4Title',
        descriptionKey: 'tourBaselineStep4Description',
      },
      {
        target: '[data-tour="nav-tasks"]',
        titleKey: 'tourBaselineStep5Title',
        descriptionKey: 'tourBaselineStep5Description',
      },
      {
        titleKey: 'tourBaselineStep6Title',
        descriptionKey: 'tourBaselineStep6Description',
      },
    ],
  },
  {
    // Feature tour of the storage statistics page: what the page shows, where
    // the platform distribution and the repository ranking live, and how the
    // trend view is narrowed with the range buttons of its tab. Version 3: the
    // copy of the second and the third stop describes the chart-first overview
    // (platform distribution donut, ranking as horizontal bars), so users who
    // saw version 2 are offered the tour again.
    // Every step carries a target, so the tour stays pending — and
    // unrecorded — through the page's initial data load, while its anchors
    // are not mounted yet; the page announces its readiness once its data has
    // landed and the tour starts complete then. The first and the last stop
    // share the tabs anchor: the tabs sit at the top of the page content, so
    // they stand in for the page itself. Gated on a dock existing: without
    // one the page shows a full-page empty state, so the platform and the
    // ranking anchors never mount although the page still announces that it
    // is ready — the tour would start on the tabs anchor alone and be
    // recorded as seen in that truncated form.
    id: 'tour-storage-stats',
    version: 3,
    route: '/storage-stats',
    when: (ctx) => ctx.hasDocks,
    steps: [
      {
        target: '[data-tour="storage-stats-tabs"]',
        titleKey: 'tourStorageStep1Title',
        descriptionKey: 'tourStorageStep1Description',
      },
      {
        target: '[data-tour="storage-stats-platform"]',
        titleKey: 'tourStorageStep2Title',
        descriptionKey: 'tourStorageStep2Description',
      },
      {
        target: '[data-tour="storage-stats-top-repos"]',
        titleKey: 'tourStorageStep3Title',
        descriptionKey: 'tourStorageStep3Description',
      },
      {
        target: '[data-tour="storage-stats-tabs"]',
        titleKey: 'tourStorageStep4Title',
        descriptionKey: 'tourStorageStep4Description',
      },
    ],
  },
  {
    // Feature tour of the dock bar, offered on the docks page. Gated on a
    // dock existing (the bar has nothing to show without one) and every step
    // targets the bar itself, so the tour stays due — and unrecorded — until
    // the bar is actually on screen: pinned, or while a repository is being
    // dragged onto it.
    id: 'tour-dock-bar',
    version: 1,
    route: '/docks',
    when: (ctx) => ctx.hasDocks,
    steps: [
      {
        target: '[data-tour="dock-bar"]',
        titleKey: 'tourDockBarStep1Title',
        descriptionKey: 'tourDockBarStep1Description',
      },
      {
        target: '[data-tour="dock-bar"]',
        titleKey: 'tourDockBarStep2Title',
        descriptionKey: 'tourDockBarStep2Description',
      },
      {
        target: '[data-tour="dock-bar"]',
        titleKey: 'tourDockBarStep3Title',
        descriptionKey: 'tourDockBarStep3Description',
      },
    ],
  },
  {
    // Feature tour of the account import, offered on the repositories page.
    // It has no precondition: the copy itself says that an account has to be
    // added on the settings page first. The one stop highlights the import
    // button of the repository toolbar, so the tour stays due — and
    // unrecorded — until the toolbar is on screen.
    id: 'tour-account-import',
    version: 1,
    route: '/repositories',
    steps: [
      {
        target: '[data-tour="import-from-account"]',
        titleKey: 'tourImportStep1Title',
        descriptionKey: 'tourImportStep1Description',
      },
    ],
  },
];

/**
 * Returns every tour of `list` that should start now, in list order, or an
 * empty array when none is due.
 *
 * A tour is due when tours are enabled, the user is on its route, its version
 * is strictly higher than the one already seen and its `when()` (if any)
 * allows it. The order of `list` decides between several due tours.
 *
 * The caller is expected to try each returned tour in order and start the
 * first one whose anchors are on the page, so that a tour whose elements are
 * not yet mounted does not block a later tour that is ready.
 */
export function selectDueTours(
  list: TourDefinition[],
  pathname: string,
  seen: (id: string) => number,
  enabled: boolean,
  ctx: TourContext,
): TourDefinition[] {
  if (!enabled) return [];
  return list.filter(
    (tour) =>
      tour.route === pathname && tour.version > seen(tour.id) && (tour.when?.(ctx) ?? true),
  );
}

/**
 * Returns the first tour of `list` that should start now, or null when none
 * is due.
 *
 * A tour is due when tours are enabled, the user is on its route, its version
 * is strictly higher than the one already seen and its `when()` (if any)
 * allows it. The order of `list` decides between several due tours.
 */
export function selectDueTour(
  list: TourDefinition[],
  pathname: string,
  seen: (id: string) => number,
  enabled: boolean,
  ctx: TourContext,
): TourDefinition | null {
  return selectDueTours(list, pathname, seen, enabled, ctx)[0] ?? null;
}

/**
 * Returns the steps of a tour that can be shown inside `root`: steps without
 * a `target` (centered overlays) and steps whose selector matches at least one
 * element. An invalid or missing selector counts as "no element" instead of
 * throwing, so a renamed element never breaks the page.
 */
export function stepsWithExistingTargets(
  steps: TourStep[],
  root: ParentNode = document,
): TourStep[] {
  return steps.filter((step) => !step.target || targetExists(step.target, root));
}

function targetExists(selector: string, root: ParentNode): boolean {
  try {
    return root.querySelector(selector) !== null;
  } catch {
    return false;
  }
}
