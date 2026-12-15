import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { HashRouter, Navigate, Routes, Route } from 'react-router-dom';
import { ErrorBoundary } from '../components/ErrorBoundary';
import { translations } from '../i18n';
import { renderWithProviders } from '../test-utils';

/**
 * The root boundary in main.tsx wraps the providers and the router, so its
 * fallback has to render with neither of them. It used to call useNavigate()
 * there, which threw a second time and left a blank page instead of the
 * fallback; the existing Error Boundary cases in SettingsView.test.tsx could
 * not see it because they replace react-router-dom with a mock.
 */

/**
 * "Go Home" returns to the root route: the app's root redirect then picks the
 * landing page from the default_landing_page setting.
 */
const ROOT_HASH = '#/';

let shouldCrash: boolean;

function Crash() {
  if (shouldCrash) throw new Error('boom');
  return <div>app alive</div>;
}

function DashboardPage() {
  return <div>dashboard page</div>;
}

function RootPage() {
  return <div>root page</div>;
}

/** Renders the boundary the way main.tsx does: no router and no providers. */
function renderRootBoundary() {
  return render(
    <ErrorBoundary>
      <Crash />
    </ErrorBoundary>,
  );
}

beforeEach(() => {
  shouldCrash = true;
  window.location.hash = '#/settings';
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  window.location.hash = '';
  vi.restoreAllMocks();
});

describe('ErrorBoundary fallback', () => {
  it('renders without a router, a config provider or an onToast callback', () => {
    renderRootBoundary();

    expect(screen.getByText(translations.en.errorBoundaryTitle)).toBeInTheDocument();
    expect(screen.getByText(translations.en.errorBoundaryDescription)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: translations.en.errorBoundaryGoHome })).toBeInTheDocument();
  });

  it('re-renders the children when Retry is pressed at the root boundary', () => {
    renderRootBoundary();

    shouldCrash = false;
    fireEvent.click(screen.getByRole('button', { name: 'Retry 1/3' }));

    expect(screen.getByText('app alive')).toBeInTheDocument();
  });

  it('sends Go Home back to the root route through the hash', () => {
    renderRootBoundary();

    fireEvent.click(screen.getByRole('button', { name: translations.en.errorBoundaryGoHome }));

    expect(window.location.hash).toBe(ROOT_HASH);
  });

  it('remounts the router on the root route when the root boundary wraps it', async () => {
    render(
      <ErrorBoundary>
        <HashRouter>
          <Routes>
            <Route path="/settings" element={<Crash />} />
            {/* Stands in for RootRedirect, which lands the user on the default page. */}
            <Route path="/" element={<Navigate to="/dashboard" replace />} />
            <Route path="/dashboard" element={<DashboardPage />} />
          </Routes>
        </HashRouter>
      </ErrorBoundary>,
    );
    expect(screen.getByText(translations.en.errorBoundaryTitle)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: translations.en.errorBoundaryGoHome }));

    // The root boundary re-rendered the app on the root route, and the root
    // redirect picked the landing page.
    expect(await screen.findByText('dashboard page')).toBeInTheDocument();
  });

  it('navigates a route-level boundary back to the root route through the hash', async () => {
    renderWithProviders(
      <HashRouter>
        <Routes>
          <Route path="/settings" element={<ErrorBoundary routeLevel><Crash /></ErrorBoundary>} />
          <Route path="/" element={<RootPage />} />
        </Routes>
      </HashRouter>,
    );
    expect(screen.getByRole('button', { name: 'errorBoundaryGoHome' })).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'errorBoundaryGoHome' }));

    await waitFor(() => expect(screen.getByText('root page')).toBeInTheDocument());
    expect(window.location.hash).toBe(ROOT_HASH);
  });

  it('re-renders the view when Go Home is pressed on the root route', async () => {
    window.location.hash = ROOT_HASH;
    render(
      <HashRouter>
        <ErrorBoundary>
          <Routes>
            <Route path="/" element={<Crash />} />
          </Routes>
        </ErrorBoundary>
      </HashRouter>,
    );

    shouldCrash = false;
    fireEvent.click(screen.getByRole('button', { name: translations.en.errorBoundaryGoHome }));

    expect(await screen.findByText('app alive')).toBeInTheDocument();
    expect(window.location.hash).toBe(ROOT_HASH);
  });

  it('still resets a boundary inside a router when the route changes', async () => {
    render(
      <HashRouter>
        <ErrorBoundary>
          <Routes>
            <Route path="/settings" element={<Crash />} />
            <Route path="/dashboard" element={<DashboardPage />} />
          </Routes>
        </ErrorBoundary>
      </HashRouter>,
    );
    expect(screen.getByText(translations.en.errorBoundaryTitle)).toBeInTheDocument();

    act(() => {
      window.location.hash = '#/dashboard';
    });

    await waitFor(() => expect(screen.getByText('dashboard page')).toBeInTheDocument());
  });
});
