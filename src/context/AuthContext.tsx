import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import type { BootstrapStatus, UserPublic } from '../shared/types.ts';
import { ApiError, apiRequest } from '../lib/api.ts';
import type { ApiRequestOptions } from '../lib/api.ts';

interface AuthContextValue {
  user: UserPublic | null;
  token: string | null;
  bootstrap: BootstrapStatus | null;
  ready: boolean;
  unreadCount: number;
  refreshBootstrap: () => Promise<void>;
  refreshUser: () => Promise<void>;
  refreshUnread: () => Promise<void>;
  setSession: (token: string, user: UserPublic) => void;
  logout: () => Promise<void>;
  apiFetch: <T>(url: string, options?: Omit<ApiRequestOptions, 'token'>) => Promise<T>;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: ReactNode }) {
  // Auth token lives strictly in React memory (never localStorage or sessionStorage).
  const [token, setToken] = useState<string | null>(null);
  const [user, setUser] = useState<UserPublic | null>(null);
  const [bootstrap, setBootstrap] = useState<BootstrapStatus | null>(null);
  const [ready, setReady] = useState(false);
  const [unreadCount, setUnreadCount] = useState(0);
  const tokenRef = useRef<string | null>(null);
  tokenRef.current = token;

  const refreshBootstrap = useCallback(async () => {
    try {
      const data = await apiRequest<BootstrapStatus>('/api/auth/bootstrap-status');
      setBootstrap(data);
    } catch {
      // Leave previous state if transiently unreachable
    }
  }, []);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const data = await apiRequest<BootstrapStatus>('/api/auth/bootstrap-status');
        if (active) setBootstrap(data);
      } catch {
        // ignore
      } finally {
        if (active) setReady(true);
      }
    })();
    return () => {
      active = false;
    };
  }, []);

  const apiFetch = useCallback(
    async <T,>(url: string, options: Omit<ApiRequestOptions, 'token'> = {}): Promise<T> => {
      try {
        return await apiRequest<T>(url, { ...options, token: tokenRef.current });
      } catch (err) {
        if (err instanceof ApiError && err.status === 401 && tokenRef.current) {
          setToken(null);
          setUser(null);
          setUnreadCount(0);
        }
        throw err;
      }
    },
    [],
  );

  const refreshUnread = useCallback(async () => {
    if (!tokenRef.current) {
      setUnreadCount(0);
      return;
    }
    try {
      const data = await apiRequest<{ unreadCount: number }>('/api/notifications', {
        token: tokenRef.current,
      });
      setUnreadCount(data.unreadCount);
    } catch {
      // ignore
    }
  }, []);

  const refreshUser = useCallback(async () => {
    if (!tokenRef.current) return;
    const data = await apiRequest<{ user: UserPublic }>('/api/auth/me', {
      token: tokenRef.current,
    });
    setUser(data.user);
  }, []);

  const setSession = useCallback(
    (nextToken: string, nextUser: UserPublic) => {
      tokenRef.current = nextToken;
      setToken(nextToken);
      setUser(nextUser);
      void refreshUnread();
      void refreshBootstrap();
    },
    [refreshUnread, refreshBootstrap],
  );

  const logout = useCallback(async () => {
    const activeToken = tokenRef.current;
    tokenRef.current = null;
    setToken(null);
    setUser(null);
    setUnreadCount(0);
    if (activeToken) {
      try {
        await apiRequest('/api/auth/logout', { method: 'POST', token: activeToken });
      } catch {
        // ignore logout error
      }
    }
    void refreshBootstrap();
  }, [refreshBootstrap]);

  return (
    <AuthContext.Provider
      value={{
        user,
        token,
        bootstrap,
        ready,
        unreadCount,
        refreshBootstrap,
        refreshUser,
        refreshUnread,
        setSession,
        logout,
        apiFetch,
      }}
    >
      {children}
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider');
  return ctx;
}
