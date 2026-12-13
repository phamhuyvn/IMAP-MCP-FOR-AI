import { useQuery } from '@tanstack/react-query';
import type { AuthResponse } from '@mailgateway/contracts';
import { api, ApiFailure } from '@/lib/api';

export const sessionKey = ['me'] as const;

export function useSession() {
  return useQuery({
    queryKey: sessionKey,
    queryFn: async (): Promise<AuthResponse | null> => {
      try {
        return await api<AuthResponse>('/auth/me');
      } catch (error) {
        if (error instanceof ApiFailure && error.status === 401) return null;
        throw error;
      }
    },
    staleTime: 60_000,
  });
}
