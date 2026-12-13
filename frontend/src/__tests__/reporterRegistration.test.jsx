import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { AuthGate } from '../components/AuthGate';
import { apiRequest, setApiAuthToken } from '../services/apiClient';

vi.mock('../services/apiClient', () => ({
  apiRequest: vi.fn(),
  setApiAuthToken: vi.fn(),
  clearApiAuthToken: vi.fn(),
}));

describe('reporter account registration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('registers, verifies email, and signs the reporter in', async () => {
    const user = userEvent.setup();
    apiRequest.mockImplementation(async (path) => {
      if (path === '/auth/register/') {
        return { detail: 'Verification code sent.' };
      }
      if (path === '/auth/verify-email/') {
        return {
          token: 'verified-reporter-token',
          user: {
            id: 41,
            username: 'maya',
            email: 'maya@campus.edu',
            first_name: 'Maya',
            last_name: 'Nair',
            is_operator: false,
          },
        };
      }
      throw new Error(`Unexpected API path: ${path}`);
    });

    const onAuthenticated = vi.fn();
    render(
      <AuthGate enabled onAuthenticated={onAuthenticated}>
        <div>Reporter dashboard</div>
      </AuthGate>
    );

    await user.click(screen.getByRole('button', { name: /Create a student\/staff account/i }));
    await user.type(screen.getByLabelText(/First name/i), 'Maya');
    await user.type(screen.getByLabelText(/Last name/i), 'Nair');
    await user.type(screen.getByLabelText(/^Username$/i), 'maya');
    await user.type(screen.getByLabelText(/Campus email/i), 'maya@campus.edu');
    await user.type(screen.getByLabelText(/Password \(10\+ characters\)/i), 'Strong-Test-Password-2026!');
    await user.type(screen.getByLabelText(/Confirm password/i), 'Strong-Test-Password-2026!');
    await user.click(screen.getByRole('button', { name: /Create reporter account/i }));

    expect(await screen.findByText(/6-digit verification code was sent/i)).toBeInTheDocument();
    expect(apiRequest).toHaveBeenCalledWith('/auth/register/', expect.objectContaining({
      method: 'POST',
      body: expect.objectContaining({
        username: 'maya',
        email: 'maya@campus.edu',
        password_confirm: 'Strong-Test-Password-2026!',
      }),
    }));

    await user.type(screen.getByLabelText(/Email verification code/i), '123456');
    await user.click(screen.getByRole('button', { name: /Verify email and sign in/i }));

    expect(await screen.findByText('Reporter dashboard')).toBeInTheDocument();
    expect(setApiAuthToken).toHaveBeenCalledWith('verified-reporter-token');
    await waitFor(() => expect(onAuthenticated).toHaveBeenCalledWith(expect.objectContaining({
      username: 'maya',
      is_operator: false,
    })));
  });

  it('does not submit registration when the passwords do not match', async () => {
    const user = userEvent.setup();
    render(<AuthGate enabled><div>Dashboard</div></AuthGate>);
    await user.click(screen.getByRole('button', { name: /Create a student\/staff account/i }));
    await user.type(screen.getByLabelText(/First name/i), 'Maya');
    await user.type(screen.getByLabelText(/^Username$/i), 'maya');
    await user.type(screen.getByLabelText(/Campus email/i), 'maya@campus.edu');
    await user.type(screen.getByLabelText(/Password \(10\+ characters\)/i), 'Strong-Test-Password-2026!');
    await user.type(screen.getByLabelText(/Confirm password/i), 'Different-Password-2026!');
    await user.click(screen.getByRole('button', { name: /Create reporter account/i }));

    expect(await screen.findByRole('alert')).toHaveTextContent(/Passwords do not match/i);
    expect(apiRequest).not.toHaveBeenCalled();
  });
});
