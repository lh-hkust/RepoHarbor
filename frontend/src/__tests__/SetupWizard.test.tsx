import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithTheme } from '../test-utils';

function mockMatchMedia() {
  vi.stubGlobal('matchMedia', vi.fn().mockImplementation((query: string) => ({
    matches: false,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })));
}

vi.mock('../api', () => ({
  api: {
    getSettings: vi.fn().mockResolvedValue({}),
    createDock: vi.fn().mockResolvedValue({ id: 'dock-1' }),
    updateSettings: vi.fn().mockResolvedValue({}),
    systemValidate: vi.fn().mockResolvedValue({ exists: true, is_dir: true }),
    systemBrowse: vi.fn().mockResolvedValue([]),
    gitCheck: vi.fn().mockResolvedValue({ available: true, version: '2.43.0' }),
  },
}));

vi.mock('react-router-dom', () => ({
  useNavigate: () => vi.fn(),
  Link: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  NavLink: ({ children, to }: { children: React.ReactNode; to: string }) => <a href={to}>{children}</a>,
  useLocation: () => ({ pathname: '/', search: '', hash: '', state: null }),
}));

vi.mock('../context/ConfigContext', () => ({
  useConfig: () => ({
    t: (key: string) => key,
  }),
}));

vi.mock('../components/FolderPickerModal', () => ({
  FolderPickerModal: () => null,
}));

import { SetupWizard } from '../components/SetupWizard';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

beforeEach(() => {
  mockMatchMedia();
});

describe('SetupWizard', () => {
  it('renders first step (welcome)', () => {
    renderWithTheme(<SetupWizard onComplete={vi.fn()} />);
    expect(screen.getByText('wizardWelcomeDesc')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'wizardNext' })).toBeInTheDocument();
  });

  it('Next button advances to step 1 (storage path)', async () => {
    const user = userEvent.setup();
    renderWithTheme(<SetupWizard onComplete={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'wizardNext' }));
    expect(screen.getByRole('button', { name: 'wizardBack' })).toBeInTheDocument();
    expect(screen.getAllByText('wizardStoragePath').length).toBeGreaterThan(0);
  });

  it('Back button returns to previous step', async () => {
    const user = userEvent.setup();
    renderWithTheme(<SetupWizard onComplete={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'wizardNext' }));
    expect(screen.getAllByText('wizardStoragePath').length).toBeGreaterThan(0);
    await user.click(screen.getByRole('button', { name: 'wizardBack' }));
    expect(screen.getByText('wizardWelcomeDesc')).toBeInTheDocument();
  });

  it('navigates through all steps to finish', async () => {
    const user = userEvent.setup();
    renderWithTheme(<SetupWizard onComplete={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'wizardNext' }));
    expect(screen.getAllByText('wizardStoragePath').length).toBeGreaterThan(0);

    await user.click(screen.getByRole('button', { name: 'wizardNext' }));
    expect(screen.getAllByText('wizardCreateDock').length).toBeGreaterThan(0);

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'wizardNext' })).toBeEnabled();
    });

    await user.click(screen.getByRole('button', { name: 'wizardNext' }));
    expect(screen.getAllByText('wizardGetStarted').length).toBeGreaterThan(0);
  });

  it('Finish calls api.createDock and api.updateSettings', async () => {
    const user = userEvent.setup();
    const { api } = await import('../api');
    const onComplete = vi.fn();
    renderWithTheme(<SetupWizard onComplete={onComplete} />);

    await user.click(screen.getByRole('button', { name: 'wizardNext' }));
    await user.click(screen.getByRole('button', { name: 'wizardNext' }));

    await waitFor(() => {
      expect(screen.getByRole('button', { name: 'wizardNext' })).toBeEnabled();
    });

    await user.click(screen.getByRole('button', { name: 'wizardNext' }));

    const finishButton = screen.getByRole('button', { name: 'wizardGetStarted' });
    await user.click(finishButton);

    await vi.waitFor(() => {
      expect(api.createDock).toHaveBeenCalled();
      expect(api.updateSettings).toHaveBeenCalledWith({ wizard_completed: 'true' });
      expect(onComplete).toHaveBeenCalled();
    }, { timeout: 6000 });
  });

  it('shows close confirmation dialog when closing before completion', async () => {
    const user = userEvent.setup();
    renderWithTheme(<SetupWizard onComplete={vi.fn()} />);

    const closeButton = screen.getByRole('button', { name: 'wizardClose' });
    await user.click(closeButton);

    expect(screen.getByText('wizardCloseConfirm')).toBeInTheDocument();
    expect(screen.getByText('wizardCloseConfirmDesc')).toBeInTheDocument();
  });

  it('cancel button dismisses close confirmation and keeps wizard open', async () => {
    const user = userEvent.setup();
    renderWithTheme(<SetupWizard onComplete={vi.fn()} />);

    await user.click(screen.getByRole('button', { name: 'wizardClose' }));
    await user.click(screen.getByRole('button', { name: 'cancel' }));

    await waitFor(() => {
      expect(screen.queryByText('wizardCloseConfirm')).not.toBeInTheDocument();
    });
    expect(screen.getByText('wizardWelcomeDesc')).toBeInTheDocument();
  });

  it('confirm close calls onComplete', async () => {
    const user = userEvent.setup();
    const onComplete = vi.fn();
    renderWithTheme(<SetupWizard onComplete={onComplete} />);

    await user.click(screen.getByRole('button', { name: 'wizardClose' }));
    await user.click(screen.getByRole('button', { name: 'close' }));

    await vi.waitFor(() => {
      expect(onComplete).toHaveBeenCalled();
    });
  });
});
