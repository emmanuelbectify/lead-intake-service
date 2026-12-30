import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { Dashboard } from './components/Dashboard';
import { LoginScreen } from './components/LoginScreen';
import { createApi } from './lib/api';
import { apiKeyStorage } from './lib/storage';

export function App({ queryClient }: { queryClient?: QueryClient }) {
  const client = useMemo(() => queryClient ?? new QueryClient({ defaultOptions: { queries: { retry: 1 } } }), [queryClient]);
  const [session, setSession] = useState<{ apiKey: string; tenantId: string } | null>(null);
  const savedKey = apiKeyStorage.get();

  return (
    <QueryClientProvider client={client}>
      {session ? (
        <Dashboard
          api={createApi(session.apiKey)}
          tenantId={session.tenantId}
          onSignOut={() => {
            apiKeyStorage.clear();
            client.clear();
            setSession(null);
          }}
        />
      ) : (
        <LoginScreen
          initialKey={savedKey ?? ''}
          onSignedIn={(apiKey, tenantId) => {
            apiKeyStorage.set(apiKey);
            setSession({ apiKey, tenantId });
          }}
        />
      )}
    </QueryClientProvider>
  );
}
