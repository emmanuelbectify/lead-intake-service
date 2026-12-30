import { QueryClient } from '@tanstack/react-query';
import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import { emptyStats, makeLead } from './fixtures';

type Handler = (url: string, init?: RequestInit) => { status: number; body: unknown };

function mockFetch(handler: Handler) {
  const fn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const { status, body } = handler(String(input), init);
    return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
  });
  vi.stubGlobal('fetch', fn);
  return fn;
}

function renderApp() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(<App queryClient={client} />);
}

async function signIn(key = 'dev-key-acme') {
  const user = userEvent.setup();
  await user.type(screen.getByLabelText('API key'), key);
  await user.click(screen.getByRole('button', { name: 'Sign in' }));
  return user;
}

beforeEach(() => localStorage.clear());
afterEach(() => vi.unstubAllGlobals());

describe('dashboard', () => {
  it('rejects an invalid API key', async () => {
    mockFetch(() => ({ status: 401, body: { error: { code: 'unauthorized', message: 'Unauthorized' } } }));
    renderApp();
    await signIn('wrong');
    expect(await screen.findByRole('alert')).toHaveTextContent('That API key is not valid.');
  });

  it('signs in and shows the tenant leads with the key as a bearer token', async () => {
    const lead = makeLead();
    const fetchMock = mockFetch((url) => {
      if (url.endsWith('/v1/me')) return { status: 200, body: { tenantId: 'acme-law' } };
      if (url.includes('/v1/stats')) return { status: 200, body: emptyStats };
      return { status: 200, body: { items: [lead], nextCursor: null } };
    });
    renderApp();
    await signIn();

    expect(await screen.findByText('Maria Lopez')).toBeInTheDocument();
    expect(screen.getByText('acme-law')).toBeInTheDocument();
    const [, init] = fetchMock.mock.calls[0]!;
    expect((init?.headers as Record<string, string>).authorization).toBe('Bearer dev-key-acme');
  });

  it('schedules a callback from the lead drawer', async () => {
    let lead = makeLead();
    const fetchMock = mockFetch((url, init) => {
      if (url.endsWith('/v1/me')) return { status: 200, body: { tenantId: 'acme-law' } };
      if (url.includes('/v1/stats')) return { status: 200, body: emptyStats };
      if (init?.method === 'PATCH') {
        const body = JSON.parse(String(init.body));
        lead = { ...lead, status: 'callback_scheduled', callbackAt: body.callbackAt };
        return { status: 200, body: lead };
      }
      return { status: 200, body: { items: [lead], nextCursor: null } };
    });
    renderApp();
    const user = await signIn();

    await user.click(await screen.findByText('Maria Lopez'));
    const drawer = screen.getByRole('complementary');
    const input = within(drawer).getByLabelText('Callback date and time');
    await user.type(input, '2030-01-15T10:30');
    await user.click(within(drawer).getByRole('button', { name: 'Schedule' }));

    await waitFor(() => {
      const patch = fetchMock.mock.calls.find(([, init]) => init?.method === 'PATCH');
      expect(patch).toBeDefined();
      expect(String(patch![0])).toContain(`/v1/leads/${lead.id}`);
      expect(JSON.parse(String(patch![1]!.body)).callbackAt).toBe(new Date('2030-01-15T10:30').toISOString());
    });
    expect(await within(drawer).findAllByText('Callback scheduled')).not.toHaveLength(0);
  });

  it('shows the server message when a rule is broken', async () => {
    const lead = makeLead();
    mockFetch((url, init) => {
      if (url.endsWith('/v1/me')) return { status: 200, body: { tenantId: 'acme-law' } };
      if (url.includes('/v1/stats')) return { status: 200, body: emptyStats };
      if (init?.method === 'PATCH')
        return { status: 422, body: { error: { code: 'lead_rule_violation', message: 'callbackAt must be in the future' } } };
      return { status: 200, body: { items: [lead], nextCursor: null } };
    });
    renderApp();
    const user = await signIn();

    await user.click(await screen.findByText('Maria Lopez'));
    const drawer = screen.getByRole('complementary');
    await user.type(within(drawer).getByLabelText('New note'), 'Left a voicemail');
    await user.click(within(drawer).getByRole('button', { name: 'Add note' }));
    expect(await within(drawer).findByRole('alert')).toHaveTextContent('callbackAt must be in the future');
  });
});
