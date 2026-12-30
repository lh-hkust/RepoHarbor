import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { ThemeProvider } from '@mui/material/styles';
import { createAppTheme } from '../theme/index';
import { Sidebar } from '../components/Sidebar';
import { translations } from '../i18n';

const testTheme = createAppTheme('light', 'base');
const en = translations.en;

vi.mock('../api', () => ({
  api: {
    listTasksFiltered: vi.fn().mockResolvedValue({ tasks: [], total: 0 }),
    toggleScheduler: vi.fn().mockResolvedValue({ enabled: true }),
  },
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => translations.en[key as keyof typeof translations.en] ?? key,
    lang: 'en',
    setLang: vi.fn(),
    docks: [],
    repositories: [],
    refresh: vi.fn(),
    schedulerStatus: { enabled: true },
    refreshScheduler: vi.fn(),
  }),
}));

vi.mock('../context/ColorModeContext', () => ({
  useColorMode: () => ({ toggleColorMode: vi.fn(), colorMode: 'light' }),
}));

vi.mock('../context/NotificationContext', () => ({
  useNotifications: () => ({ unreadCount: 0 }),
}));

function mockMatchMedia() {
  // Desktop-ish: neither down('md') nor down('lg') match.
  const matchMediaMock = vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
  vi.stubGlobal('matchMedia', matchMediaMock);
}

function renderSidebar() {
  return render(
    <ThemeProvider theme={testTheme}>
      <MemoryRouter initialEntries={['/collections']}>
        <Sidebar />
      </MemoryRouter>
    </ThemeProvider>,
  );
}

beforeEach(() => {
  mockMatchMedia();
  window.localStorage.clear();
});

describe('Sidebar fleets navigation (C5-A1)', () => {
  it('renders the Fleets entry beside Docks in the management group, linking to /collections', () => {
    renderSidebar();

    // The entry: the management group keeps Docks and gains Fleets.
    expect(screen.getByText(en.sidebarGroupManagement)).toBeInTheDocument();
    const link = screen.getByRole('link', { name: en.collectionNounPlural });
    expect(link).toHaveAttribute('href', '/collections');
    expect(screen.getByRole('link', { name: en.navDocks })).toBeInTheDocument();

    // The icon aligns with the Outlined family the Dock entry set
    // (design §5.1: SailingOutlined, the DockOutlined precedent).
    expect(within(link).getByTestId('SailingOutlinedIcon')).toBeInTheDocument();
  });

  it('keeps the collapsed behavior of the other entries: icon-only with the label as tooltip', async () => {
    const user = userEvent.setup();
    // The persisted collapsed state (the Sidebar precedent of the other
    // entries) collapses every entry to its icon.
    window.localStorage.setItem('repoharbor:sidebar-collapsed', 'true');
    renderSidebar();

    // No label anywhere: the entry is icon-only, like every other one.
    expect(screen.queryByText(en.collectionNounPlural)).not.toBeInTheDocument();
    expect(screen.queryByText(en.navDocks)).not.toBeInTheDocument();

    // The link survives with its route and the Outlined icon.
    const link = screen.getAllByRole('link').find(a => a.getAttribute('href') === '/collections')!;
    expect(link).toBeDefined();
    expect(within(link as HTMLElement).getByTestId('SailingOutlinedIcon')).toBeInTheDocument();

    // The label lives on the collapsed entry's tooltip, like every other
    // entry's collapsed rendering.
    await user.hover(link as HTMLElement);
    expect(await screen.findByText(en.collectionNounPlural)).toBeInTheDocument();
  });
});
