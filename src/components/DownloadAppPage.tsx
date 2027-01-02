import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Check,
  CheckCircle2,
  Copy,
  Download,
  History,
  Loader2,
  QrCode,
  ShieldCheck,
  Smartphone,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../context/AuthContext.tsx';
import { enableWebPushNotifications } from '../lib/fcmClient.ts';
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

export const DownloadAppPage: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate: _onNavigate }) => {
  const { profile } = useAuth();
  const [latest, setLatest] = useState<(AppRelease & { available?: boolean; apiDownloadUrl?: string }) | null>(null);
  const [history, setHistory] = useState<AppRelease[]>([]);
  const [loading, setLoading] = useState(true);
  const [qrUrl, setQrUrl] = useState('');
  const [copiedHash, setCopiedHash] = useState(false);

  // Real APK download progress state
  const [dlBusy, setDlBusy] = useState(false);
  const [dlProgress, setDlProgress] = useState<number | null>(null);
  const [dlError, setDlError] = useState('');
  const [dlDone, setDlDone] = useState(false);

  // Separate optional browser web-shortcut (PWA) state
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [webNote, setWebNote] = useState('');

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
        } else {
          setLatest(null);
        }
        setHistory(((hist as { items?: AppRelease[] })?.items) ?? []);
      })
      .finally(() => setLoading(false));

    const onBeforeInstall = (e: Event) => {
      e.preventDefault();
      setInstallPrompt(e as BeforeInstallPromptEvent);
    };
    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    return () => window.removeEventListener('beforeinstallprompt', onBeforeInstall);
  }, []);

  const handleDownloadApk = async (release: AppRelease & { apiDownloadUrl?: string }) => {
    const url = release.apiDownloadUrl || `/api/app/releases/download?releaseId=${encodeURIComponent(release.id)}`;
    setDlBusy(true);
    setDlError('');
    setDlDone(false);
    setDlProgress(0);

    try {
      const resp = await fetch(url);
      if (!resp.ok) {
        const errData = (await resp.json().catch(() => ({}))) as { error?: string };
        throw new Error(errData.error || `Download failed (HTTP ${resp.status}).`);
      }
      const ct = (resp.headers.get('content-type') ?? '').toLowerCase();
      if (ct.includes('text/html')) {
        throw new Error('The download returned an unexpected response. Please try again shortly.');
      }

      const total = Number(resp.headers.get('content-length') || release.fileSizeBytes || 0);
      if (!resp.body) {
        // Fallback direct navigation
        window.location.href = url;
        setDlDone(true);
        return;
      }

      const reader = resp.body.getReader();
      const chunks: BlobPart[] = [];
      let received = 0;
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        received += value.byteLength;
        if (total > 0) {
          setDlProgress(Math.min(100, Math.round((received / total) * 100)));
        }
      }

      const blob = new Blob(chunks, { type: 'application/vnd.android.package-archive' });
      const blobUrl = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = blobUrl;
      a.download = `GovCareer-v${release.versionName.replace(/[^a-zA-Z0-9._-]/g, '')}.apk`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(blobUrl), 60_000);
      setDlProgress(100);
      setDlDone(true);
    } catch (err) {
      setDlError(err instanceof Error ? err.message : 'Download interrupted. Please check your connection and retry.');
      setDlProgress(null);
    } finally {
      setDlBusy(false);
    }
  };

  const handleCopyHash = (hash: string) => {
    navigator.clipboard?.writeText(hash).catch(() => undefined);
    setCopiedHash(true);
    setTimeout(() => setCopiedHash(false), 2000);
  };

  const handleOptionalPwa = async () => {
    if (!installPrompt) {
      setWebNote('To save a quick browser shortcut: in Chrome tap menu ⋮ → Add to Home screen; on Safari tap Share → Add to Home Screen.');
      return;
    }
    await installPrompt.prompt();
    setInstallPrompt(null);
  };

  const handleBrowserAlerts = async () => {
    const res = await enableWebPushNotifications(
      profile?.notificationCategories ?? [],
      profile?.preferredLocations ?? []
    );
    setWebNote(res.message);
  };

  return (
    <div className="max-w-6xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      {/* Primary Native Android APK Download Hero */}
      <section className="bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white rounded-3xl p-8 sm:p-12 grid md:grid-cols-12 gap-8 items-center">
        <div className="md:col-span-8 space-y-5">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-sky-300 bg-white/10 px-3 py-1 rounded-full">
            <Smartphone className="w-3.5 h-3.5" /> Official Native Android Application
          </div>

          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
            GovCareer for Android
          </h1>
          <p className="text-sm sm:text-base text-slate-300 leading-relaxed max-w-2xl">
            Browse verified government, Indian Army, Agniveer, Navy, Air Force, UPSC, SSC, Banking, Railway, and private-sector vacancies on your phone. Get instant job alerts, check eligibility, save opportunities, and track applications with the same Google account as the website.
          </p>

          {loading ? (
            <div className="inline-flex items-center gap-2 text-sm text-sky-200">
              <Loader2 className="w-4 h-4 animate-spin" /> Checking latest Android release…
            </div>
          ) : latest ? (
            <div className="space-y-3">
              <button
                type="button"
                disabled={dlBusy}
                onClick={() => void handleDownloadApk(latest)}
                className="inline-flex items-center justify-center gap-2.5 px-7 py-4 text-sm font-bold tracking-wide bg-sky-400 text-slate-950 rounded-xl hover:bg-sky-300 transition-colors cursor-pointer disabled:opacity-70 shadow-lg"
              >
                {dlBusy ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                {dlBusy
                  ? dlProgress !== null
                    ? `DOWNLOADING… ${dlProgress}%`
                    : 'PREPARING DOWNLOAD…'
                  : 'DOWNLOAD GOVCAREER FOR ANDROID'}
              </button>

              {dlBusy && dlProgress !== null && (
                <div className="max-w-sm h-2 bg-white/15 rounded-full overflow-hidden">
                  <div className="h-full bg-sky-300 transition-all duration-150" style={{ width: `${dlProgress}%` }} />
                </div>
              )}

              {dlDone && (
                <div className="inline-flex items-center gap-2 text-xs text-emerald-300 font-medium">
                  <CheckCircle2 className="w-4 h-4" /> APK downloaded! Open the file from your browser downloads to install.
                </div>
              )}

              {dlError && (
                <div className="p-3 bg-rose-500/20 border border-rose-400/40 rounded-xl text-xs text-rose-100 flex items-start gap-2 max-w-md">
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{dlError}</span>
                </div>
              )}

              <div className="flex flex-wrap gap-x-5 gap-y-1 text-xs text-slate-300 pt-1">
                <span>Version <strong className="text-white">v{latest.versionName}</strong></span>
                <span>Size <strong className="text-white">{formatBytes(latest.fileSizeBytes)}</strong></span>
                <span>Requires <strong className="text-white">{latest.minAndroidVersion}</strong></span>
                <span>Released <strong className="text-white">{latest.releaseDate}</strong></span>
              </div>
            </div>
          ) : (
            <div className="p-4 bg-white/10 border border-white/20 rounded-xl max-w-xl space-y-1.5">
              <div className="text-sm font-semibold text-white">Android APK temporarily unavailable</div>
              <p className="text-xs text-slate-300 leading-relaxed">
                No signed production APK is currently published for public download. Please check back shortly.
              </p>
            </div>
          )}
        </div>

        <div className="md:col-span-4 flex flex-col items-center">
          <div className="bg-white p-4 rounded-2xl shadow-xl text-center space-y-2">
            {qrUrl ? (
              <img src={qrUrl} alt="Scan QR code to open GovCareer download page on Android" className="w-44 h-44 mx-auto" />
            ) : (
              <div className="w-44 h-44 flex items-center justify-center text-slate-400">
                <QrCode className="w-10 h-10" />
              </div>
            )}
            <p className="text-xs font-semibold text-slate-800">Scan to open on Android</p>
          </div>
        </div>
      </section>

      {/* Release Details & Checksum */}
      {latest && (
        <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-slate-100 pb-4">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-5 h-5 text-emerald-700" />
              <h2 className="font-display text-xl font-bold text-slate-950">Verified Release Information</h2>
            </div>
            <span className="text-xs font-mono text-slate-500">Package: {latest.packageName}</span>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-4 text-sm">
            {[
              { label: 'App Name', value: 'GovCareer' },
              { label: 'Version', value: `v${latest.versionName}` },
              { label: 'Version Code', value: String(latest.versionCode) },
              { label: 'File Size', value: formatBytes(latest.fileSizeBytes) },
              { label: 'Release Date', value: latest.releaseDate },
              { label: 'Min Android', value: latest.minAndroidVersion },
            ].map((item) => (
              <div key={item.label} className="p-3 bg-slate-50 rounded-xl">
                <div className="text-[11px] text-slate-500">{item.label}</div>
                <div className="font-semibold text-slate-950 mt-0.5">{item.value}</div>
              </div>
            ))}
          </div>

          {latest.releaseNotes && (
            <div className="space-y-1.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500">What's New</h3>
              <p className="text-sm text-slate-700 whitespace-pre-line leading-relaxed">{latest.releaseNotes}</p>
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
                onClick={() => handleCopyHash(latest.sha256Checksum)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold border border-slate-300 bg-white rounded-lg hover:bg-slate-100 shrink-0 cursor-pointer"
              >
                {copiedHash ? <Check className="w-3.5 h-3.5 text-emerald-700" /> : <Copy className="w-3.5 h-3.5" />}
                {copiedHash ? 'Copied' : 'Copy'}
              </button>
            </div>
          )}
        </section>
      )}

      {/* Installation Instructions */}
      <section className="bg-white border border-slate-200 rounded-2xl p-6 sm:p-8 space-y-4">
        <h2 className="font-display text-xl font-bold text-slate-950">How to Install GovCareer on Android</h2>
        <ol className="grid sm:grid-cols-2 lg:grid-cols-4 gap-4 text-sm text-slate-700">
          {[
            { step: '1', title: 'Download the APK', desc: 'Tap "DOWNLOAD GOVCAREER FOR ANDROID" above using Chrome on your Android phone.' },
            { step: '2', title: 'Open the file', desc: 'When the download finishes, tap the downloaded GovCareer .apk file from your notification bar or Downloads.' },
            { step: '3', title: 'Allow installation', desc: 'If prompted, allow "Install unknown apps" for Chrome in Settings, then tap Install.' },
            { step: '4', title: 'Sign in & enable alerts', desc: 'Open GovCareer, continue with Google, and allow notifications for live job & Agniveer alerts.' },
          ].map((s) => (
            <li key={s.step} className="p-4 bg-slate-50 border border-slate-200 rounded-xl space-y-1.5">
              <div className="w-6 h-6 rounded-full bg-indigo-950 text-white text-xs font-bold flex items-center justify-center">
                {s.step}
              </div>
              <div className="font-semibold text-slate-950">{s.title}</div>
              <p className="text-xs text-slate-600 leading-relaxed">{s.desc}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Version History */}
      {history.length > 0 && (
        <section className="bg-white border border-slate-200 rounded-2xl p-6 space-y-4">
          <div className="flex items-center gap-2">
            <History className="w-4 h-4 text-slate-600" />
            <h2 className="font-display text-lg font-bold text-slate-950">Previous Versions</h2>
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
        </section>
      )}

      {/* Optional Browser Shortcut (Secondary — NOT the native Android APK!) */}
      <section className="bg-slate-100 border border-slate-200 rounded-2xl p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div className="space-y-1">
          <div className="text-xs font-semibold text-slate-500 uppercase tracking-wider">Optional Browser Feature</div>
          <h3 className="text-sm font-bold text-slate-900">iPhone / Desktop Web Shortcut & Browser Alerts</h3>
          <p className="text-xs text-slate-600">
            Using iOS or a laptop? Add a browser shortcut or enable browser notifications instead of the Android APK.
          </p>
          {webNote && <p className="text-xs text-indigo-800 pt-1">{webNote}</p>}
        </div>
        <div className="flex flex-wrap gap-2 shrink-0">
          <button
            type="button"
            onClick={() => void handleOptionalPwa()}
            className="px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            Add Web Shortcut
          </button>
          <button
            type="button"
            onClick={() => void handleBrowserAlerts()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-white border border-slate-300 text-slate-800 rounded-lg hover:bg-slate-50 cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" /> Browser Alerts
          </button>
        </div>
      </section>
    </div>
  );
};
