import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router-dom';
import * as api from '../api';
import { connectRealtime, disconnectRealtime } from '../realtime';

const AuthContext = createContext(null);

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null);
  const [status, setStatus] = useState('loading'); // loading | authenticated | anonymous

  const signedIn = useCallback((data) => {
    setUser(data.user);
    setStatus('authenticated');
  }, []);

  useEffect(() => {
    api.setSessionExpiredHandler(() => {
      setUser(null);
      setStatus('anonymous');
    });
    // On page load the in-memory access token is gone; the httpOnly cookie restores the session
    api.refreshSession().then(signedIn, () => setStatus('anonymous'));
  }, [signedIn]);

  // One live connection while logged in; closed on logout or session expiry
  useEffect(() => {
    if (status === 'authenticated') connectRealtime();
    else if (status === 'anonymous') disconnectRealtime();
  }, [status]);

  const value = useMemo(
    () => ({
      user,
      status,
      login: async (email, password) => signedIn(await api.login(email, password)),
      register: async (email, password, name) => signedIn(await api.register(email, password, name)),
      logout: async () => {
        await api.logout().catch(() => {});
        setUser(null);
        setStatus('anonymous');
      },
    }),
    [user, status, signedIn],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

// eslint-disable-next-line react-refresh/only-export-components
export const useAuth = () => useContext(AuthContext);

/** Renders children only for logged-in users; otherwise redirects to /login */
export function RequireAuth({ children }) {
  const { status } = useAuth();
  const location = useLocation();
  if (status === 'loading') return <div className="loading-container"><p>Loading…</p></div>;
  if (status === 'anonymous') return <Navigate to="/login" replace state={{ from: location.pathname }} />;
  return children;
}
