import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '../App';
import { createFixflowService } from '../services/fixflowService';
import { createSimulationStore } from '../services/mockSimulation';

describe('FixFlow Agent UI workflow integration', () => {
  it('validates complaint intake before calling API', async () => {
    const user = userEvent.setup();
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });
    const createSpy = vi.spyOn(service, 'createComplaint');

    render(
      <App
        customService={service}
        initialUseSimulation={true}
        initialTab="new-complaint"
        pollIntervalMs={20}
      />
    );

    await user.click(screen.getByRole('button', { name: /Launch Agent Triage/i }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/Reporter name and campus email/i);
    expect(createSpy).not.toHaveBeenCalled();
  });

  it('pauses at Human Approval Gate with email unchecked by default, requires confirmation, and skips email unless checked', async () => {
    const user = userEvent.setup();
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });
    const approveSpy = vi.spyOn(service, 'approveRun');

    render(
      <App
        customService={service}
        initialUseSimulation={true}
        initialTab="new-complaint"
        pollIntervalMs={20}
      />
    );

    await user.click(screen.getByRole('button', { name: /Lab Pipe Leak/i }));
    await user.click(screen.getByRole('button', { name: /Launch Agent Triage/i }));

    expect(await screen.findByText(/Human Approval Required/i, {}, { timeout: 3000 })).toBeInTheDocument();

    // 9-step timeline should be rendered
    expect(screen.getByLabelText(/9-step AI agent execution timeline/i)).toBeInTheDocument();

    // Email checkbox MUST default to unchecked
    const emailCheckbox = screen.getByRole('checkbox', {
      name: /Authorize sending notification email via Resend API/i,
    });
    expect(emailCheckbox).not.toBeChecked();

    // Clicking Approve & Execute opens confirmation dialog before irreversible action
    await user.click(screen.getByRole('button', { name: /Approve & Execute/i }));
    expect(screen.getByRole('alertdialog', { name: /Confirm irreversible approval action/i })).toBeInTheDocument();
    expect(approveSpy).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ send_email: false }),
        expect.objectContaining({ idempotencyKey: expect.any(String) })
      );
    });

    expect(await screen.findByText(/Work Order Finalized:/i, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText(/Not Sent \(skipped_by_user\)/i)).toBeInTheDocument();
  });

  it('dispatches simulated email only when operator explicitly checks email authorization and confirms', async () => {
    const user = userEvent.setup();
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });
    const approveSpy = vi.spyOn(service, 'approveRun');

    render(
      <App
        customService={service}
        initialUseSimulation={true}
        initialTab="new-complaint"
        pollIntervalMs={20}
      />
    );

    await user.click(screen.getByRole('button', { name: /HVAC Failure/i }));
    await user.click(screen.getByRole('button', { name: /Launch Agent Triage/i }));

    expect(await screen.findByText(/Human Approval Required/i, {}, { timeout: 3000 })).toBeInTheDocument();

    const emailCheckbox = screen.getByRole('checkbox', {
      name: /Authorize sending notification email via Resend API/i,
    });
    await user.click(emailCheckbox);
    expect(emailCheckbox).toBeChecked();

    await user.click(screen.getByRole('button', { name: /Approve & Execute/i }));
    await user.click(screen.getByRole('button', { name: /Confirm & Execute/i }));

    await waitFor(() => {
      expect(approveSpy).toHaveBeenCalledWith(
        expect.any(String),
        expect.objectContaining({ send_email: true }),
        expect.objectContaining({ idempotencyKey: expect.any(String) })
      );
    });

    expect(await screen.findByText(/Work Order Finalized:/i, {}, { timeout: 3000 })).toBeInTheDocument();
    expect(screen.getByText(/Sent \(sim_re_/i)).toBeInTheDocument();
  });

  it('allows rejecting a draft work order with a required reason and creates no work order', async () => {
    const user = userEvent.setup();
    const service = createFixflowService({ useSimulation: true, simStore: createSimulationStore() });

    render(
      <App
        customService={service}
        initialUseSimulation={true}
        initialTab="new-complaint"
        pollIntervalMs={20}
      />
    );

    await user.click(screen.getByRole('button', { name: /Lab Pipe Leak/i }));
    await user.click(screen.getByRole('button', { name: /Launch Agent Triage/i }));

    expect(await screen.findByText(/Human Approval Required/i, {}, { timeout: 3000 })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Reject Draft/i }));
    await user.type(
      screen.getByLabelText(/Rejection Reason/i),
      'Duplicate radio dispatch already handled.'
    );
    await user.click(screen.getByRole('button', { name: /Confirm Rejection/i }));

    expect(await screen.findByText(/Draft Work Order Rejected/i)).toBeInTheDocument();
    expect(screen.queryByText(/Work Order Finalized:/i)).not.toBeInTheDocument();
  });
});
