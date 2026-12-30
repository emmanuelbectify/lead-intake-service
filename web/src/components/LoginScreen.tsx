import { useState, type FormEvent } from 'react';
import { ApiError, createApi } from '../lib/api';

interface Props {
  initialKey: string;
  onSignedIn: (apiKey: string, tenantId: string) => void;
}

export function LoginScreen({ initialKey, onSignedIn }: Props) {
  const [apiKey, setApiKey] = useState(initialKey);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const { tenantId } = await createApi(apiKey.trim()).me();
      onSignedIn(apiKey.trim(), tenantId);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 401 ? 'That API key is not valid.' : 'Could not reach the server.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <main className="login">
      <form className="login-card" onSubmit={submit}>
        <div className="brand">
          <span className="brand-mark" aria-hidden>◉</span> Lead Intake
        </div>
        <h1>Sign in to your workspace</h1>
        <p className="muted">Qualified leads from your AI voice agent, ready for follow-up.</p>
        <label htmlFor="api-key">API key</label>
        <input
          id="api-key"
          type="password"
          autoComplete="off"
          value={apiKey}
          onChange={(e) => setApiKey(e.target.value)}
          placeholder="dev-key-acme"
          required
        />
        {error && <p role="alert" className="error-text">{error}</p>}
        <button className="btn btn-primary" type="submit" disabled={loading || !apiKey.trim()}>
          {loading ? 'Signing in…' : 'Sign in'}
        </button>
        <p className="hint">Demo keys: <code>dev-key-acme</code> or <code>dev-key-brightside</code></p>
      </form>
    </main>
  );
}
