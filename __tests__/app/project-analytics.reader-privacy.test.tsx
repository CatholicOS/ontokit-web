import { cleanup, render, screen } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import ProjectAnalyticsPage from '@/app/projects/[id]/analytics/page';

vi.mock('next-auth/react', () => ({ useSession: () => ({ data: null, status: 'unauthenticated' }) }));
vi.mock('next/navigation', () => ({ useParams: () => ({ id: 'public-project' }), useRouter: () => ({ push: vi.fn() }), usePathname: () => '/projects/public-project/analytics', useSearchParams: () => new URLSearchParams() }));
const json = (value: unknown) => new Response(JSON.stringify(value), { status: 200, headers: { 'Content-Type': 'application/json' } });
let client: QueryClient;
beforeEach(() => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  vi.stubGlobal('fetch', vi.fn(async (input: string | URL | Request) => {
    const endpoint = new URL(String(input)).pathname.split('/').at(-1)!;
    if (endpoint === 'public-project') return json({ id: endpoint, name: 'Ontology', is_public: true });
    if (endpoint === 'activity') return json({ daily_counts: [{ date: '2026-12-01', count: 8 }], total_events: 8, top_editors: [] });
    if (endpoint === 'hot-entities') return json([]);
    if (endpoint === 'contributors') return json([]);
    return json({});
  }));
});
afterEach(() => { cleanup(); client.clear(); vi.unstubAllGlobals(); });

describe('analytics for a reader whose identities are withheld', () => {
  it('shows the edit count and a sign-in note instead of "No contributor data"', async () => {
    render(<QueryClientProvider client={client}><ProjectAnalyticsPage /></QueryClientProvider>);
    expect(await screen.findByText('8 edits in the last 30 days')).toBeDefined();
    expect(screen.getByText('Sign in as a project member to see who.')).toBeDefined();
    expect(screen.queryByText('No contributor data')).toBeNull();
  });
});
