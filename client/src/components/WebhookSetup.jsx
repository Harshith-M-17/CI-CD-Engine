/** Shown once, right after the secret is created or rotated (it is never shown again) */
function WebhookSetup({ webhook }) {
  return (
    <div className="webhook-setup">
      <h3>🔔 Connect GitHub (copy these now — the secret is shown only once)</h3>
      <ol>
        <li>GitHub → your repository → <b>Settings → Webhooks → Add webhook</b></li>
        <li>Payload URL: <code>{webhook.url}</code></li>
        <li>Content type: <code>{webhook.contentType}</code></li>
        <li>Secret: <code className="secret">{webhook.secret}</code></li>
        <li>Events: <b>Just the push event</b></li>
      </ol>
      <p className="muted">
        GitHub must be able to reach the payload URL. Locally, expose the API with a tunnel and set
        <code> PUBLIC_URL</code> on the server.
      </p>
    </div>
  );
}

export default WebhookSetup;
