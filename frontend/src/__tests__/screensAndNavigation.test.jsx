import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { createFixflowService } from '../services/fixflowService';
import { createSimulationStore } from '../services/mockSimulation';

describe('Dashboard, Multilingual Intake, Work Orders, History, Activity & Navigation', () => {
  it('renders Dashboard empty state cleanly and handles API offline errors without crashing', async () => {
    const failingService = {
      useSimulation: false,
      checkHealth: vi.fn().mockRejectedValue(new Error('Network down')),
      listComplaints: vi.fn().mockRejectedValue(new Error('Unable to reach the FixFlow backend API.')),
      listWorkOrders: vi.fn().mockResolvedValue({ count: 0, results: [] }),
    };

    render(<App customService={failingService} initialUseSimulation={false} initialTab="dashboard" />);

    expect(await screen.findByText(/Campus Operations Dashboard/i)).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent(/Unable to reach the FixFlow backend API/i);
    expect(screen.getByText(/No agent executions recorded yet/i)).toBeInTheDocument();
    expect(screen.getByText(/Backend Offline/i)).toBeInTheDocument();
  });

  it('supports Malayalam complaint submission and reflects live metrics across Dashboard, Work Orders, History, and Activity', async () => {
    const user = userEvent.setup();
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });

    render(
      <App
        customService={service}
        initialUseSimulation={true}
        initialTab="dashboard"
        pollIntervalMs={20}
      />
    );

    // Navigate to New Complaint via Dashboard button
    await user.click(screen.getByRole('button', { name: /Submit Complaint/i }));

    // Toggle to Malayalam UI & fill Malayalam sample
    await user.click(screen.getByRole('button', { name: 'മലയാളം' }));
    expect(screen.getByText(/ക്യാമ്പസ് പരാതി സമർപ്പിക്കുക/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Malayalam \(മലയാളം\)/i }));
    await user.click(screen.getByRole('button', { name: /Launch Agent Triage/i }));

    // Wait for AWAITING_APPROVAL
    expect(await screen.findByText(/Human Approval Required/i, {}, { timeout: 3000 })).toBeInTheDocument();

    // Approve without email
    await user.click(screen.getByRole('button', { name: /Approve & Execute/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));
    expect(await screen.findByText(/Work Order Finalized:/i, {}, { timeout: 3000 })).toBeInTheDocument();

    // Navigate to Work Orders screen
    const nav = screen.getByRole('navigation', { name: /Primary navigation/i });
    const woButtons = screen.getAllByRole('button', { name: /Work Orders/i });
    await user.click(woButtons[0]);

    expect(await screen.findByText(/Work-Order Management/i)).toBeInTheDocument();
    expect(screen.getAllByText(/SIM-WO-2026-0042/i).length).toBeGreaterThanOrEqual(2);
    expect(screen.getAllByText(/Electrical Engineering/i).length).toBeGreaterThanOrEqual(1);

    // Navigate to Complaint History & search Malayalam text
    await user.click(screen.getAllByRole('button', { name: /Complaint History/i })[0]);
    expect(await screen.findByText(/Complaint History & Duplicate Inspection/i)).toBeInTheDocument();
    const searchInput = screen.getByLabelText(/Search complaint history/i);
    await user.type(searchInput, 'മെയിൻ');
    expect(screen.getAllByText(/മെയിൻ അക്കാദമിക് ബ്ലോക്ക്/i).length).toBeGreaterThanOrEqual(2);

    // Navigate to Agent Activity screen
    await user.click(screen.getAllByRole('button', { name: /Agent Activity/i })[0]);
    expect(await screen.findByText(/Agent Activity & Audit Trace/i)).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /User Approval Record/i })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: /Verified Outcome/i })).toBeInTheDocument();
    expect(nav).toBeInTheDocument();
  });

  it('supports responsive mobile menu navigation and dark/light theme toggling', async () => {
    const user = userEvent.setup();
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });

    render(<App customService={service} initialUseSimulation={true} initialTab="dashboard" />);

    // Toggle dark theme
    const themeBtn = screen.getByRole('button', { name: /Switch to dark theme/i });
    await user.click(themeBtn);
    expect(document.documentElement.classList.contains('dark')).toBe(true);

    // Open mobile navigation menu and switch to Approvals
    const menuBtn = screen.getByRole('button', { name: /Open navigation menu/i });
    await user.click(menuBtn);
    const mobileNav = screen.getByRole('navigation', { name: /Mobile navigation/i });
    expect(mobileNav).toBeInTheDocument();

    const mobileApprovalsBtn = mobileNav.querySelectorAll('button')[3];
    await user.click(mobileApprovalsBtn);
    await waitFor(() => {
      expect(screen.getByText(/Human Approval Queue/i)).toBeInTheDocument();
    });
  });
});
