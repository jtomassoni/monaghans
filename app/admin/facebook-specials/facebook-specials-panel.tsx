'use client';

import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { showToast } from '@/components/toast';

export default function FacebookSpecialsPanel({
  initialUrl,
  loginSavedAt,
  timeZone,
  notice,
}: {
  initialUrl: string;
  loginSavedAt: string | null;
  timeZone: string;
  notice: string | null;
}) {
  const router = useRouter();
  const [url, setUrl] = useState(initialUrl);
  const [cookie, setCookie] = useState('');
  const [saving, setSaving] = useState(false);
  const [savingLogin, setSavingLogin] = useState(false);
  const [disconnecting, setDisconnecting] = useState(false);
  const [scanning, setScanning] = useState(false);
  const announced = useRef(false);
  const dayStamp = new Intl.DateTimeFormat('en-US', { timeZone, month: 'long', day: 'numeric', year: 'numeric' });

  useEffect(() => {
    if (!notice || announced.current) return;
    announced.current = true;
    if (notice === 'connected') showToast('Facebook account connected', 'success');
    else showToast('Facebook login did not finish', 'error', notice);
    router.replace('/admin/facebook-specials');
  }, [notice, router]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    try {
      const response = await fetch('/api/facebook-public-page', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showToast('Could not save the page', 'error', data.error || 'Try the public Facebook URL again.');
        return;
      }
      setUrl(data.url || '');
      showToast(data.url ? 'Facebook page saved' : 'Facebook page cleared', 'success');
    } catch {
      showToast('Could not save the page', 'error', 'Try again.');
    } finally {
      setSaving(false);
    }
  }

  async function saveLogin(event: FormEvent) {
    event.preventDefault();
    setSavingLogin(true);
    try {
      const response = await fetch('/api/facebook-specials/visitor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cookie }),
      });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showToast('Could not save the Facebook login', 'error', data.error || 'Try again.');
        return;
      }
      setCookie('');
      showToast('Facebook login saved', 'success');
      router.refresh();
    } catch {
      showToast('Could not save the Facebook login', 'error', 'Try again.');
    } finally {
      setSavingLogin(false);
    }
  }

  async function disconnect() {
    if (!window.confirm('Remove this Facebook login?')) return;
    setDisconnecting(true);
    try {
      const response = await fetch('/api/facebook-specials/visitor', { method: 'DELETE' });
      if (!response.ok) {
        showToast('Could not disconnect Facebook', 'error', 'Try again.');
        return;
      }
      showToast('Facebook account disconnected', 'success');
      router.refresh();
    } catch {
      showToast('Could not disconnect Facebook', 'error', 'Try again.');
    } finally {
      setDisconnecting(false);
    }
  }

  async function scanLastDay() {
    setScanning(true);
    try {
      const response = await fetch('/api/facebook-specials/scan', { method: 'POST' });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) {
        showToast('Scan failed', 'error', data.error || 'Try again.');
        return;
      }
      showToast(data.ok ? 'Scan finished' : 'Scan finished with a problem', data.ok ? 'success' : 'error', data.summary);
    } catch {
      showToast('Scan failed', 'error', 'Try again.');
    } finally {
      setScanning(false);
    }
  }

  return (
    <div className="max-w-3xl space-y-6">
      <form onSubmit={saveLogin} className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <h2 className="text-sm font-medium text-gray-700 dark:text-gray-200">Facebook login</h2>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          The check runs at 6 AM, 10 AM, and noon, and opens the page the same way your browser does. Paste the cookie from a facebook.com request while you are logged in. It stays on the server and is only used to read this page.
        </p>
        <p className="mt-2 text-sm text-gray-500 dark:text-gray-400">
          In Chrome, open Facebook, then View, Developer, Developer Tools, Network. Reload, click the first facebook.com request, and copy the request header named cookie.
        </p>
        {loginSavedAt ? (
          <div className="mt-4 flex flex-wrap items-center gap-3">
            <p className="text-sm text-gray-900 dark:text-white">
              Login saved {dayStamp.format(new Date(loginSavedAt))}.
            </p>
            <button
              type="button"
              onClick={disconnect}
              disabled={disconnecting}
              className="rounded-xl border border-gray-300 px-4 py-2 text-sm font-semibold text-gray-700 disabled:opacity-60 dark:border-gray-600 dark:text-gray-200"
            >
              {disconnecting ? 'Removing…' : 'Remove login'}
            </button>
          </div>
        ) : null}
        <textarea
          value={cookie}
          onChange={(event) => setCookie(event.target.value)}
          autoComplete="off"
          spellCheck={false}
          rows={4}
          placeholder="c_user=...; xs=..."
          className="mt-4 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 font-mono text-xs text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-white"
        />
        <button
          type="submit"
          disabled={savingLogin || cookie.trim().length === 0}
          className="mt-4 rounded-xl bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-60"
        >
          {savingLogin ? 'Saving…' : 'Save login'}
        </button>
      </form>

      <form onSubmit={save} className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-gray-700 dark:bg-gray-800">
        <label className="block text-sm font-medium text-gray-700 dark:text-gray-200" htmlFor="facebook-page-url">
          Public Facebook page
        </label>
        <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">
          Paste the page URL. Scan the last 24 hours to see what the posts look like. The scan does not add specials or send email. The check runs at 6 AM, 10 AM, and noon. When it finds a food special or football game, it adds it and emails you.
        </p>
        <input
          id="facebook-page-url"
          type="url"
          inputMode="url"
          placeholder="https://www.facebook.com/your-page"
          value={url}
          onChange={(event) => setUrl(event.target.value)}
          className="mt-4 w-full rounded-xl border border-gray-300 bg-white px-3 py-2 text-gray-900 dark:border-gray-600 dark:bg-gray-900 dark:text-white"
        />
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="submit"
            disabled={saving}
            className="rounded-xl bg-red-600 px-4 py-2 font-semibold text-white disabled:opacity-60"
          >
            {saving ? 'Saving…' : 'Save page'}
          </button>
          <button
            type="button"
            onClick={scanLastDay}
            disabled={scanning}
            className="rounded-xl border border-gray-300 px-4 py-2 font-semibold text-gray-700 disabled:opacity-60 dark:border-gray-600 dark:text-gray-200"
          >
            {scanning ? 'Scanning…' : 'Scan last 24 hours'}
          </button>
        </div>
      </form>
    </div>
  );
}
