import React, { useEffect, useState } from 'react';
import {
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Download,
  History,
  QrCode,
  Send,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../context/AuthContext.tsx';
import { enableWebPushNotifications, sendTestPushToSelf } from '../lib/fcmClient.ts';
import type { AppRelease, AppRoute } from '../types/govcareer.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

function formatBytes(bytes?: number): string {
  if (!bytes || bytes <= 0) return '—';
  const mb = bytes / (1024 * 1024);
  return mb >= 1 ? `${mb.toFixed(1)} MB` : `${Math.round(bytes / 1024)} KB`;
}

export const DownloadAppPage: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate }) => {
  const { user, profile } = useAuth();
  const [latest, setLatest] = useState<(AppRelease & { available?: boolean; apiDownloadUrl?: string }) | null>(null);
  const [history, setHistory] = useState<AppRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [qrUrl, setQrUrl] = useState('');
  const [copiedHash, setCopiedHash] = useState(false);
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const targetUrl = `${window.location.origin}/download-app`;
    QRCode.toDataURL(targetUrl, { width: 220, margin: 2 }).then(setQrUrl).catch(() => undefined);

    Promise.all([
      fetch('/api/app/releases/latest', { cache: 'no-store' }).then((r) => r.json()).catch(() => null),
      fetch('/api/app/releases/history', { cache: 'no-store' }).then((r) => r.json()).catch(() => ({ items: [] })),
    ])
      .then(([lat, hist]) => {
        if (lat && (lat as { available?: boolean }).available) {
          setLatest(lat as AppRelease & { available?: boolean; apiDownloadUrl?: string });
        }
        setHistory(((hist as { items?: AppRelease[] })?.items) ?? []);
      })
      .finally(() => setLoading(false));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    const onInstalled = () => setInstalled(true);
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallPwa = async () => {
    if (!installPrompt) {
      setStatusMsg(
        'On Android Chrome: tap menu ⋮ → "Install app" or "Add to Home screen". On iPhone Safari: tap Share → "Add to Home Screen".'
      );
      return;
    }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstalled(true);
      setStatusMsg('GovCareer installed! Open it from your home screen and enable notifications.');
    }
    setInstallPrompt(null);
  };

  const handleEnablePush = async () => {
    setBusy(true);
    const res = await enableWebPushNotifications(
      profile?.notificationCategories ?? [],
      profile?.preferredLocations ?? []
    );
    setStatusMsg(res.message);
    setBusy(false);
  };

  const handleTestAlert = async () => {
    if (!user) {
      onNavigate('auth');
      return;
    }
    setBusy(true);
    try {
      const res = await sendTestPushToSelf();
      setStatusMsg(res.message);
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Test alert failed.');
    } finally {
      setBusy(false);
    }
  };

  const copyChecksum = (hash: string) => {
    navigator.clipboard?.writeText(hash).catch(() => undefined);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      {/* Hero Banner: Signed Android APK + Instant PWA */}
      <div className="bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white rounded-3xl p-8 sm:p-12 grid md:grid-cols-12 gap-8 items-center">
        <div className="md:col-span-8 space-y-5">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-sky-300 bg-white/10 px-3 py-1 rounded-full">
            <Smartphone className="w-3.5 h-3.5" /> Official Android App · com.govcareer.app
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
            Download GovCareer for Android & Get Instant Job Alerts.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed max-w-2xl">
            Same Google account, live jobs, Indian Army/Agniveer alerts, saved vacancies, and application tracker as the website — synchronized in real time.
          </p>

          <div className="flex flex-wrap gap-3 pt-1">
            {latest?.apiDownloadUrl ? (
              <a
                href={latest.apiDownloadUrl}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold bg-sky-400 text-slate-950 rounded-xl hover:bg-sky-300 transition-colors"
              >
                <Download className="w-4 h-4" /> Download APK v{latest.versionName}
              </a>
            ) : (
              <button
                type="button"
                onClick={() => void handleInstallPwa()}
                className="inline-flex items-center gap-2 px-6 py-3 text-sm font-semibold bg-sky-400 text-slate-950 rounded-xl hover:bg-sky-300 cursor-pointer"
              >
                {installed ? <CheckCircle2 className="w-4 h-4" /> : <Download className="w-4 h-4" />}
                {installed ? 'Installed on Device' : 'Install App (Instant PWA)'}
              </button>
            )}

            <button
              type="button"
              onClick={() => void handleInstallPwa()}
              className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium bg-white text-slate-950 rounded-xl hover:bg-slate-100 cursor-pointer"
            >
              <Smartphone className="w-4 h-4" /> Add to Home Screen
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleEnablePush()}
              className="inline-flex items-center gap-2 px-4 py-3 text-sm font-semibold bg-white/10 border border-white/20 text-white rounded-xl hover:bg-white/20 cursor-pointer disabled:opacity-60"
            >
              <Bell className="w-4 h-4" /> Enable Alerts
            </button>

            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTestAlert()}
              className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium bg-white/10 border border-white/20 text-white rounded-xl hover:bg-white/20 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-4 h-4" /> Test
            </button>
          </div>

          {statusMsg && (
            <div className="p-3.5 text-xs bg-white/10 border border-white/15 rounded-xl text-sky-100">
              {statusMsg}
            </div>
          )}
        </div>

        <div className="md:col-span-4 flex flex-col items-center">
          <div className="bg-white p-4 rounded-2xl shadow-xl text-center space-y-2">
            {qrUrl ? (
              <img src={qrUrl} alt="Scan to open GovCareer download page" className="w-44 h-44 mx-auto" />
            ) : (
              <div className="w-44 h-44 flex items-center justify-center text-slate-400">
                <QrCode className="w-10 h-10" />
              </div>
            )}
            <p className="text-xs font-semibold text-slate-800">Scan on your Android phone</p>
          </div>
        </div>
      </div>

      {/* Latest Signed APK Metadata Card */}
      <div className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-100 pb-4">
          <div className="flex items-center gap-2.5">
            <ShieldCheck className="w-5 h-5 text-emerald-700" />
            <h2 className="font-display text-xl font-bold text-slate-950">Latest Published Release</h2>
          </div>
          <span className="text-xs font-mono text-slate-500">Package: com.govcareer.app</span>
        </div>

        {loading ? (
          <p className="text-sm text-slate-500">Checking release registry…</p>
        ) : latest ? (
          <div className="space-y-5">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-4 text-sm">
              <div className="p-3.5 bg-slate-50 rounded-xl">
                <div className="text-xs text-slate-500">Current Version</div>
                <div className="font-display font-bold text-slate-950 mt-0.5">v{latest.versionName} ({latest.versionCode})</div>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-xl">
                <div className="text-xs text-slate-500">File Size</div>
                <div className="font-display font-bold text-slate-950 mt-0.5">{formatBytes(latest.fileSizeBytes)}</div>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-xl">
                <div className="text-xs text-slate-500">Release Date</div>
                <div className="font-display font-bold text-slate-950 mt-0.5">{latest.releaseDate}</div>
              </div>
              <div className="p-3.5 bg-slate-50 rounded-xl">
                <div className="text-xs text-slate-500">Min Android</div>
                <div className="font-display font-bold text-slate-950 mt-0.5">{latest.minAndroidVersion}</div>
              </div>
            </div>

            {latest.releaseNotes && (
              <div className="space-y-1">
                <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">What's New</h3>
                <p className="text-sm text-slate-700 whitespace-pre-line">{latest.releaseNotes}</p>
              </div>
            )}

            {latest.sha256Checksum && (
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <div className="text-[11px] font-semibold text-slate-500 uppercase">SHA-256 Checksum</div>
                  <div className="font-mono text-xs text-slate-800 break-all">{latest.sha256Checksum}</div>
                </div>
                <button
                  type="button"
                  onClick={() => copyChecksum(latest.sha256Checksum)}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-100 shrink-0 cursor-pointer"
                >
                  {copiedHash ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedHash ? 'Copied' : 'Copy'}
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="p-5 bg-amber-50 border border-amber-200 rounded-xl text-sm text-amber-950 space-y-1">
            <div className="font-semibold">Signed release APK pending upload</div>
            <p className="text-xs text-amber-900">
              No signed production APK has been published yet in Admin → APK Releases. In the meantime, use <strong>Install App (Instant PWA)</strong> above for full-screen mobile access and live push notifications.
            </p>
          </div>
        )}
      </div>

      {/* Installation Instructions */}
      <div className="grid sm:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <h2 className="font-display text-lg font-bold text-slate-950">How to Install the Android APK</h2>
          <ol className="space-y-2 text-sm text-slate-600 list-decimal list-inside">
            <li>Tap <strong>Download APK</strong> above over HTTPS.</li>
            <li>Open the downloaded <span className="font-mono text-xs">GovCareer-*.apk</span> file.</li>
            <li>When prompted, allow <em>Install unknown apps</em> for your browser.</li>
            <li>Tap <strong>Install</strong>, open GovCareer, and sign in with the same Google account.</li>
            <li>Allow <strong>Notifications</strong> to receive Army/Agniveer, job & deadline alerts in the background.</li>
          </ol>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <h2 className="font-display text-lg font-bold text-slate-950">Instant PWA (Android & iPhone)</h2>
          <ol className="space-y-2 text-sm text-slate-600 list-decimal list-inside">
            <li><strong>Android Chrome/Edge:</strong> tap menu ⋮ → <em>Install app</em>.</li>
            <li><strong>iPhone/iPad Safari (iOS 16.4+):</strong> tap <em>Share</em> → <em>Add to Home Screen</em>.</li>
            <li>Open the GovCareer icon and tap <strong>Enable Alerts</strong> for lock-screen notifications.</li>
          </ol>
        </div>
      </div>

      {/* Release History */}
      {history.length > 0 && (
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h2 className="font-display text-lg font-bold text-slate-950">Release History</h2>
          </div>
          <div className="divide-y divide-slate-100 text-sm">
            {history.map((r) => (
              <div key={r.id} className="py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                <div>
                  <span className="font-semibold text-slate-950">v{r.versionName}</span>
                  <span className="text-xs text-slate-500 ml-2">
                    {r.releaseDate} · {formatBytes(r.fileSizeBytes)} · {r.minAndroidVersion}
                  </span>
                </div>
                <a
                  href={`/api/app/releases/download?releaseId=${encodeURIComponent(r.id)}`}
                  className="text-xs font-semibold text-indigo-800 hover:underline"
                >
                  Download APK
                </a>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
