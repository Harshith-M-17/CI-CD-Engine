import { useEffect, useState } from 'react';
import { deleteProjectEnv, getProjectEnv, setProjectEnv } from '../api';

/** Project variables. Secret values are write-only: shown as hidden, replaceable, never readable. */
function EnvVars({ projectId }) {
  const [vars, setVars] = useState([]);
  const [form, setForm] = useState({ key: '', value: '', secret: true });
  const [message, setMessage] = useState('');

  useEffect(() => {
    getProjectEnv(projectId).then((data) => setVars(data.env), (err) => setMessage(err.error));
  }, [projectId]);

  const save = async (e) => {
    e.preventDefault();
    setMessage('');
    try {
      setVars((await setProjectEnv(projectId, form.key.trim(), form.value, form.secret)).env);
      setForm({ key: '', value: '', secret: true });
      setMessage('✅ Saved — applies on the next deploy');
    } catch (err) {
      setMessage(`❌ ${err.error}`);
    }
  };

  const remove = async (key) => {
    if (!window.confirm(`Delete ${key}?`)) return;
    try {
      setVars((await deleteProjectEnv(projectId, key)).env);
    } catch (err) {
      setMessage(`❌ ${err.error}`);
    }
  };

  return (
    <div className="build-info-card">
      <h3>🔐 Environment variables</h3>
      <p className="muted">Encrypted at rest and passed to the container at deploy time. PORT is set automatically.</p>
      {vars.length > 0 && (
        <table className="env-table">
          <tbody>
            {vars.map((v) => (
              <tr key={v.key}>
                <td><code>{v.key}</code></td>
                <td>{v.secret ? <span className="muted">•••••••• (secret)</span> : <code>{v.value}</code>}</td>
                <td><button className="link-button" onClick={() => remove(v.key)}>Delete</button></td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <form className="env-form" onSubmit={save}>
        <input placeholder="KEY" value={form.key} onChange={(e) => setForm({ ...form, key: e.target.value })} required />
        <input
          placeholder="value"
          type={form.secret ? 'password' : 'text'}
          value={form.value}
          onChange={(e) => setForm({ ...form, value: e.target.value })}
          autoComplete="off"
          required
        />
        <label className="checkbox-label">
          <input type="checkbox" checked={form.secret} onChange={(e) => setForm({ ...form, secret: e.target.checked })} />
          Secret
        </label>
        <button type="submit">Save</button>
      </form>
      {message && <p>{message}</p>}
    </div>
  );
}

export default EnvVars;
