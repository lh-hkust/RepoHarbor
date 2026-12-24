import { afterEach, describe, expect, it, vi } from 'vitest';
import { translations } from '../i18n';
import {
  selectDueTour,
  selectDueTours,
  stepsWithExistingTargets,
  tourList,
  type TourContext,
  type TourDefinition,
  type TourStep,
} from '../tours/tourRegistry';

const ctx: TourContext = { hasDocks: true };
const neverSeen = () => 0;
const centeredStep: TourStep = { titleKey: 'title', descriptionKey: 'description' };

function makeTour(overrides: Partial<TourDefinition> & Pick<TourDefinition, 'id'>): TourDefinition {
  return { version: 1, route: '/dashboard', steps: [centeredStep], ...overrides };
}

describe('tourList', () => {
  it('ships the baseline onboarding tour', () => {
    expect(tourList.find((tour) => tour.id === 'tour-baseline')).toEqual({
      id: 'tour-baseline',
      version: 1,
      route: '/dashboard',
      steps: [
        { titleKey: 'tourBaselineStep1Title', descriptionKey: 'tourBaselineStep1Description' },
        { target: '[data-tour="nav-docks"]', titleKey: 'tourBaselineStep2Title', descriptionKey: 'tourBaselineStep2Description' },
        { target: '[data-tour="nav-repositories"]', titleKey: 'tourBaselineStep3Title', descriptionKey: 'tourBaselineStep3Description' },
        { target: '[data-tour="nav-sync-items"]', titleKey: 'tourBaselineStep4Title', descriptionKey: 'tourBaselineStep4Description' },
        { target: '[data-tour="nav-tasks"]', titleKey: 'tourBaselineStep5Title', descriptionKey: 'tourBaselineStep5Description' },
        { titleKey: 'tourBaselineStep6Title', descriptionKey: 'tourBaselineStep6Description' },
      ],
    });
  });

  it('walks the baseline tour through the four sidebar entries in order', () => {
    const baseline = tourList.find((tour) => tour.id === 'tour-baseline');
    const targets = baseline?.steps.map((step) => step.target);

    expect(targets).toEqual([
      undefined,
      '[data-tour="nav-docks"]',
      '[data-tour="nav-repositories"]',
      '[data-tour="nav-sync-items"]',
      '[data-tour="nav-tasks"]',
      undefined,
    ]);
  });

  it('ships the storage statistics feature tour', () => {
    const tour = tourList.find((candidate) => candidate.id === 'tour-storage-stats');

    expect(tour).toBeDefined();
    // Version 3: the copy of steps 2 and 3 describes the chart-first overview,
    // so the tour is offered again to users who saw version 2.
    expect(tour?.version).toBe(3);
    expect(tour?.route).toBe('/storage-stats');
    // Gated on a dock existing: without one the page shows its full-page
    // empty state and the platform and ranking anchors never mount.
    expect(tour?.when).toBeInstanceOf(Function);
    // No centered step: the page's first visit lands in its initial data
    // load, where no anchor is mounted, and a centered step would show —
    // and burn — the one-time tour there. The first and last stops share
    // the tabs anchor, which stands in for the page itself.
    expect(tour?.steps.every((step) => step.target !== undefined)).toBe(true);
    expect(tour?.steps).toEqual([
      { target: '[data-tour="storage-stats-tabs"]', titleKey: 'tourStorageStep1Title', descriptionKey: 'tourStorageStep1Description' },
      { target: '[data-tour="storage-stats-platform"]', titleKey: 'tourStorageStep2Title', descriptionKey: 'tourStorageStep2Description' },
      { target: '[data-tour="storage-stats-top-repos"]', titleKey: 'tourStorageStep3Title', descriptionKey: 'tourStorageStep3Description' },
      { target: '[data-tour="storage-stats-tabs"]', titleKey: 'tourStorageStep4Title', descriptionKey: 'tourStorageStep4Description' },
    ]);
  });

  it('ships the dock bar feature tour', () => {
    const tour = tourList.find((candidate) => candidate.id === 'tour-dock-bar');

    expect(tour).toBeDefined();
    expect(tour?.version).toBe(1);
    expect(tour?.route).toBe('/docks');
    expect(tour?.when).toBeInstanceOf(Function);
    expect(tour?.steps).toEqual([
      { target: '[data-tour="dock-bar"]', titleKey: 'tourDockBarStep1Title', descriptionKey: 'tourDockBarStep1Description' },
      { target: '[data-tour="dock-bar"]', titleKey: 'tourDockBarStep2Title', descriptionKey: 'tourDockBarStep2Description' },
      { target: '[data-tour="dock-bar"]', titleKey: 'tourDockBarStep3Title', descriptionKey: 'tourDockBarStep3Description' },
    ]);
  });

  it('aims every highlighted step at a data-tour attribute', () => {
    for (const tour of tourList) {
      for (const step of tour.steps) {
        if (step.target !== undefined) {
          expect(step.target).toMatch(/^\[data-tour="[^"]+"\]$/);
        }
      }
    }
  });

  it('only references i18n keys that exist in every language', () => {
    for (const tour of tourList) {
      for (const step of tour.steps) {
        expect(translations.en).toHaveProperty(step.titleKey);
        expect(translations.zh).toHaveProperty(step.titleKey);
        expect(translations.en).toHaveProperty(step.descriptionKey);
        expect(translations.zh).toHaveProperty(step.descriptionKey);
      }
    }
  });

  it('gives every tour a unique id and a positive whole version', () => {
    const ids = tourList.map((tour) => tour.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const tour of tourList) {
      expect(Number.isInteger(tour.version) && tour.version > 0).toBe(true);
      expect(tour.steps.length).toBeGreaterThan(0);
    }
  });
});

describe('selectDueTour', () => {
  it('selects a tour whose version is newer than the one already seen', () => {
    const tour = makeTour({ id: 'tour-a', version: 2 });
    const seen = vi.fn(() => 1);

    expect(selectDueTour([tour], '/dashboard', seen, true, ctx)).toBe(tour);
    expect(seen).toHaveBeenCalledWith('tour-a');
  });

  it('does not select a tour whose current version was already seen', () => {
    const tour = makeTour({ id: 'tour-a', version: 2 });

    expect(selectDueTour([tour], '/dashboard', () => 2, true, ctx)).toBeNull();
  });

  it('does not select a tour when an even newer version was already seen', () => {
    const tour = makeTour({ id: 'tour-a', version: 2 });

    expect(selectDueTour([tour], '/dashboard', () => 3, true, ctx)).toBeNull();
  });

  it('does not select a tour on another route', () => {
    const tour = makeTour({ id: 'tour-a' });

    expect(selectDueTour([tour], '/repositories', neverSeen, true, ctx)).toBeNull();
  });

  it('matches the route exactly', () => {
    const tour = makeTour({ id: 'tour-a' });

    expect(selectDueTour([tour], '/dashboard/items', neverSeen, true, ctx)).toBeNull();
  });

  it('skips a tour whose when() returns false', () => {
    const tour = makeTour({ id: 'tour-a', when: () => false });

    expect(selectDueTour([tour], '/dashboard', neverSeen, true, ctx)).toBeNull();
  });

  it('selects a tour whose when() returns true and hands it the context', () => {
    const when = vi.fn(() => true);
    const tour = makeTour({ id: 'tour-a', when });

    expect(selectDueTour([tour], '/dashboard', neverSeen, true, ctx)).toBe(tour);
    expect(when).toHaveBeenCalledTimes(1);
    expect(when).toHaveBeenCalledWith(ctx);
  });

  it('selects nothing while tours are disabled', () => {
    const tour = makeTour({ id: 'tour-a' });

    expect(selectDueTour([tour], '/dashboard', neverSeen, false, ctx)).toBeNull();
  });

  it('selects nothing from an empty list', () => {
    expect(selectDueTour([], '/dashboard', neverSeen, true, ctx)).toBeNull();
  });

  it('returns the first due tour in list order', () => {
    const first = makeTour({ id: 'tour-first' });
    const second = makeTour({ id: 'tour-second', version: 5 });

    expect(selectDueTour([first, second], '/dashboard', neverSeen, true, ctx)).toBe(first);
  });

  it('moves on to the next tour when an earlier one is not due', () => {
    const seenAlready = makeTour({ id: 'tour-seen' });
    const gated = makeTour({ id: 'tour-gated', when: () => false });
    const elsewhere = makeTour({ id: 'tour-elsewhere', route: '/settings' });
    const due = makeTour({ id: 'tour-due' });
    const seen = (id: string) => (id === 'tour-seen' ? 1 : 0);

    expect(selectDueTour([seenAlready, gated, elsewhere, due], '/dashboard', seen, true, ctx)).toBe(
      due,
    );
  });

  it('starts the storage stats tour on the storage statistics page', () => {
    expect(selectDueTour(tourList, '/storage-stats', neverSeen, true, ctx)).toMatchObject({
      id: 'tour-storage-stats',
    });
  });

  it('does not start the storage stats tour on another route', () => {
    expect(selectDueTour(tourList, '/settings', neverSeen, true, ctx)).toBeNull();
  });

  it('does not start the storage stats tour once its version was seen', () => {
    const seen = (id: string) => (id === 'tour-storage-stats' ? 3 : 0);

    expect(selectDueTour(tourList, '/storage-stats', seen, true, ctx)).toBeNull();
  });

  it('starts the storage stats tour again for a user who saw version 1', () => {
    const seen = (id: string) => (id === 'tour-storage-stats' ? 1 : 0);

    expect(selectDueTour(tourList, '/storage-stats', seen, true, ctx)).toMatchObject({
      id: 'tour-storage-stats',
      version: 3,
    });
  });

  it('starts the storage stats tour again for a user who saw version 2', () => {
    const seen = (id: string) => (id === 'tour-storage-stats' ? 2 : 0);

    expect(selectDueTour(tourList, '/storage-stats', seen, true, ctx)).toMatchObject({
      id: 'tour-storage-stats',
      version: 3,
    });
  });

  it('does not start the storage stats tour without any dock', () => {
    expect(selectDueTour(tourList, '/storage-stats', neverSeen, true, { hasDocks: false })).toBeNull();
  });

  it('starts the dock bar tour on the docks page when a dock exists', () => {
    expect(selectDueTour(tourList, '/docks', neverSeen, true, ctx)).toMatchObject({
      id: 'tour-dock-bar',
    });
  });

  it('does not start the dock bar tour without any dock', () => {
    expect(selectDueTour(tourList, '/docks', neverSeen, true, { hasDocks: false })).toBeNull();
  });

  it('does not start the dock bar tour once its version was seen', () => {
    const seen = (id: string) => (id === 'tour-dock-bar' ? 1 : 0);

    expect(selectDueTour(tourList, '/docks', seen, true, ctx)).toBeNull();
  });
});

describe('selectDueTours', () => {
  it('returns a tour whose version is newer than the one already seen', () => {
    const tour = makeTour({ id: 'tour-a', version: 2 });
    const seen = vi.fn(() => 1);

    expect(selectDueTours([tour], '/dashboard', seen, true, ctx)).toEqual([tour]);
    expect(seen).toHaveBeenCalledWith('tour-a');
  });

  it('does not return a tour whose current version was already seen', () => {
    const tour = makeTour({ id: 'tour-a', version: 2 });

    expect(selectDueTours([tour], '/dashboard', () => 2, true, ctx)).toEqual([]);
  });

  it('does not return a tour when an even newer version was already seen', () => {
    const tour = makeTour({ id: 'tour-a', version: 2 });

    expect(selectDueTours([tour], '/dashboard', () => 3, true, ctx)).toEqual([]);
  });

  it('does not return a tour on another route', () => {
    const tour = makeTour({ id: 'tour-a' });

    expect(selectDueTours([tour], '/repositories', neverSeen, true, ctx)).toEqual([]);
  });

  it('matches the route exactly', () => {
    const tour = makeTour({ id: 'tour-a' });

    expect(selectDueTours([tour], '/dashboard/items', neverSeen, true, ctx)).toEqual([]);
  });

  it('skips a tour whose when() returns false', () => {
    const tour = makeTour({ id: 'tour-a', when: () => false });

    expect(selectDueTours([tour], '/dashboard', neverSeen, true, ctx)).toEqual([]);
  });

  it('returns a tour whose when() returns true and hands it the context', () => {
    const when = vi.fn(() => true);
    const tour = makeTour({ id: 'tour-a', when });

    expect(selectDueTours([tour], '/dashboard', neverSeen, true, ctx)).toEqual([tour]);
    expect(when).toHaveBeenCalledTimes(1);
    expect(when).toHaveBeenCalledWith(ctx);
  });

  it('returns nothing while tours are disabled', () => {
    const tour = makeTour({ id: 'tour-a' });

    expect(selectDueTours([tour], '/dashboard', neverSeen, false, ctx)).toEqual([]);
  });

  it('returns nothing from an empty list', () => {
    expect(selectDueTours([], '/dashboard', neverSeen, true, ctx)).toEqual([]);
  });

  it('returns all due tours in list order', () => {
    const first = makeTour({ id: 'tour-first' });
    const second = makeTour({ id: 'tour-second', version: 5 });

    expect(selectDueTours([first, second], '/dashboard', neverSeen, true, ctx)).toEqual([
      first,
      second,
    ]);
  });

  it('skips non-due tours and returns only the due ones in list order', () => {
    const seenAlready = makeTour({ id: 'tour-seen' });
    const gated = makeTour({ id: 'tour-gated', when: () => false });
    const elsewhere = makeTour({ id: 'tour-elsewhere', route: '/settings' });
    const due = makeTour({ id: 'tour-due' });
    const seen = (id: string) => (id === 'tour-seen' ? 1 : 0);

    expect(selectDueTours([seenAlready, gated, elsewhere, due], '/dashboard', seen, true, ctx)).toEqual([
      due,
    ]);
  });

  it('returns multiple due tours on the same route in list order', () => {
    const first = makeTour({ id: 'tour-first' });
    const second = makeTour({ id: 'tour-second' });

    expect(selectDueTours([first, second], '/dashboard', neverSeen, true, ctx)).toEqual([
      first,
      second,
    ]);
  });
});

describe('stepsWithExistingTargets', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  function renderTargets(): void {
    document.body.innerHTML =
      '<nav data-tour="nav-docks"></nav><button data-tour="sync-now"></button>';
  }

  it('keeps a step without a target so that it shows as a centered overlay', () => {
    expect(stepsWithExistingTargets([centeredStep])).toEqual([centeredStep]);
  });

  it('keeps a step whose target exists', () => {
    renderTargets();
    const targeted: TourStep = { ...centeredStep, target: '[data-tour="nav-docks"]' };

    expect(stepsWithExistingTargets([targeted])).toEqual([targeted]);
  });

  it('drops a step whose target does not exist', () => {
    renderTargets();
    const missing: TourStep = { ...centeredStep, target: '[data-tour="removed-long-ago"]' };

    expect(stepsWithExistingTargets([missing])).toEqual([]);
  });

  it('does not throw on an invalid selector', () => {
    const broken: TourStep = { ...centeredStep, target: '[data-tour=' };

    expect(() => stepsWithExistingTargets([broken])).not.toThrow();
    expect(stepsWithExistingTargets([broken])).toEqual([]);
  });

  it('keeps the surviving steps in their original order', () => {
    renderTargets();
    const first: TourStep = { ...centeredStep, target: '[data-tour="nav-docks"]' };
    const missing: TourStep = { ...centeredStep, target: '[data-tour="missing"]' };
    const last: TourStep = { ...centeredStep, target: '[data-tour="sync-now"]' };

    expect(stepsWithExistingTargets([centeredStep, first, missing, last])).toEqual([
      centeredStep,
      first,
      last,
    ]);
  });

  it('only looks for targets inside the given root', () => {
    renderTargets();
    const root = document.createElement('section');
    root.innerHTML = '<button data-tour="sync-now"></button>';
    const outside: TourStep = { ...centeredStep, target: '[data-tour="nav-docks"]' };
    const inside: TourStep = { ...centeredStep, target: '[data-tour="sync-now"]' };

    expect(stepsWithExistingTargets([outside, inside], root)).toEqual([inside]);
  });
});
