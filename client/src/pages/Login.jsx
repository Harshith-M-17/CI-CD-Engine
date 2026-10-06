import { useState } from 'react';
import { Navigate, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../auth/AuthContext';
import '../components/BuildForm.css';
import './Login.css';

function Login() {
  const { status, login, register } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [mode, setMode] = useState('login');
  const [form, setForm] = useState({ email: '', password: '', name: '' });
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  if (status === 'authenticated') return <Navigate to={location.state?.from || '/'} replace />;

  const update = (key) => (e) => setForm({ ...form, [key]: e.target.value });

  const submit = async (e) => {
    e.preventDefault();
    setError('');
    setBusy(true);
    try {
      if (mode === 'login') await login(form.email, form.password);
      else await register(form.email, form.password, form.name.trim());
      navigate(location.state?.from || '/', { replace: true });
    } catch (err) {
      setError(err.error || 'Something went wrong');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="login-page">
      <div className="build-form-container">
        <h2>{mode === 'login' ? 'Log in to DeployForge' : 'Create your DeployForge account'}</h2>
        <form onSubmit={submit} className="build-form">
          {mode === 'register' && (
            <div className="form-group">
              <label htmlFor="name">Name (optional)</label>
              <input id="name" value={form.name} onChange={update('name')} disabled={busy} />
            </div>
          )}
          <div className="form-group">
            <label htmlFor="email">Email</label>
            <input id="email" type="email" value={form.email} onChange={update('email')} required disabled={busy} autoComplete="email" />
          </div>
          <div className="form-group">
            <label htmlFor="password">Password{mode === 'register' && ' (at least 8 characters)'}</label>
            <input
              id="password"
              type="password"
              value={form.password}
              onChange={update('password')}
              minLength={mode === 'register' ? 8 : undefined}
              required
              disabled={busy}
              autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
            />
          </div>
          {error && <div className="error-message">{error}</div>}
          <button type="submit" className="submit-btn" disabled={busy}>
            {busy ? '…' : mode === 'login' ? 'Log in' : 'Create account'}
          </button>
        </form>
        <p className="login-switch">
          {mode === 'login' ? 'No account yet? ' : 'Already have an account? '}
          <button type="button" className="link-button" onClick={() => { setMode(mode === 'login' ? 'register' : 'login'); setError(''); }}>
            {mode === 'login' ? 'Create one' : 'Log in'}
          </button>
        </p>
      </div>
    </div>
  );
}

export default Login;
