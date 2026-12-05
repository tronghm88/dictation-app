import { useState } from 'react';
import type { ReactNode } from 'react';
import { QueryClientProvider } from '@tanstack/react-query';
import type { QueryClient } from '@tanstack/react-query';
import { createApiClient } from '../api';
import type { ApiClient } from '../api';
import { AuthProvider } from './auth/AuthContext';
import { createQueryClient } from './queryClient';

interface AppProvidersProps {
  children: ReactNode;
  /** Injected in tests; created once per app otherwise. */
  api?: ApiClient;
  queryClient?: QueryClient;
}

export function AppProviders({ children, api, queryClient }: AppProvidersProps) {
  const [apiClient] = useState(() => api ?? createApiClient());
  const [client] = useState(() => queryClient ?? createQueryClient());
  return (
    <QueryClientProvider client={client}>
      <AuthProvider api={apiClient}>{children}</AuthProvider>
    </QueryClientProvider>
  );
}
