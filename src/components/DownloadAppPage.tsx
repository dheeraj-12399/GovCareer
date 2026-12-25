import React, { useEffect, useState } from 'react';
import {
  Bell,
  CheckCircle2,
  Download,
  QrCode,
  Send,
  Smartphone,
} from 'lucide-react';
import QRCode from 'qrcode';
import { useAuth } from '../context/AuthContext.tsx';
import { enableWebPushNotifications, sendTestPushToSelf } from '../lib/fcmClient.ts';
import type { AppRoute } from '../types/govcareer.ts';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

export const DownloadAppPage: React.FC<{ onNavigate: (route: AppRoute) => void }> = ({ onNavigate }) => {
  const { user, profile } = useAuth();
  const [qrUrl, setQrUrl] = useState('');
  const [installPrompt, setInstallPrompt] = useState<BeforeInstallPromptEvent | null>(null);
  const [installed, setInstalled] = useState(false);
  const [statusMsg, setStatusMsg] = useState('');
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const appOrigin = window.location.origin;
    QRCode.toDataURL(appOrigin, { width: 220, margin: 2 }).then(setQrUrl).catch(() => undefined);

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

  const handleInstall = async () => {
    if (!installPrompt) {
      setStatusMsg(
        'On Android Chrome: tap the ⋮ menu → "Install app" or "Add to Home screen". On iPhone Safari: tap Share → "Add to Home Screen".'
      );
      return;
    }
    await installPrompt.prompt();
    const choice = await installPrompt.userChoice;
    if (choice.outcome === 'accepted') {
      setInstalled(true);
      setStatusMsg('GovCareer installed! Open it from your home screen and enable alerts.');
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
      setStatusMsg(err instanceof Error ? err.message : 'Test failed.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-12 space-y-10">
      <div className="bg-gradient-to-br from-slate-950 via-indigo-950 to-slate-900 text-white rounded-3xl p-8 sm:p-12 grid md:grid-cols-12 gap-8 items-center">
        <div className="md:col-span-8 space-y-5">
          <div className="inline-flex items-center gap-2 text-xs font-semibold text-sky-300 bg-white/10 px-3 py-1 rounded-full">
            <Smartphone className="w-3.5 h-3.5" /> Installable Mobile App (Android & iPhone)
          </div>
          <h1 className="font-display text-3xl sm:text-4xl font-bold tracking-tight leading-tight">
            Put GovCareer on your home screen & get instant job alerts.
          </h1>
          <p className="text-sm text-slate-300 leading-relaxed max-w-xl">
            No app store download or APK risk. Install the official GovCareer app straight from your browser for full-screen browsing, live auto-syncing jobs, and real lock-screen push notifications.
          </p>

          <div className="flex flex-wrap gap-3 pt-1">
            <button
              type="button"
              onClick={() => void handleInstall()}
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold bg-white text-slate-950 rounded-xl hover:bg-slate-100 cursor-pointer"
            >
              {installed ? <CheckCircle2 className="w-4 h-4 text-emerald-700" /> : <Download className="w-4 h-4" />}
              {installed ? 'Installed' : 'Install App'}
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleEnablePush()}
              className="inline-flex items-center gap-2 px-5 py-3 text-sm font-semibold bg-sky-400 text-slate-950 rounded-xl hover:bg-sky-300 cursor-pointer disabled:opacity-60"
            >
              <Bell className="w-4 h-4" /> Enable Push Alerts
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleTestAlert()}
              className="inline-flex items-center gap-2 px-4 py-3 text-sm font-medium bg-white/10 border border-white/20 text-white rounded-xl hover:bg-white/20 cursor-pointer disabled:opacity-60"
            >
              <Send className="w-4 h-4" /> Test Alert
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
              <img src={qrUrl} alt="Open GovCareer on your phone" className="w-44 h-44 mx-auto" />
            ) : (
              <div className="w-44 h-44 flex items-center justify-center text-slate-400">
                <QrCode className="w-10 h-10" />
              </div>
            )}
            <p className="text-xs font-semibold text-slate-800">Scan to open on phone</p>
          </div>
        </div>
      </div>

      <div className="grid sm:grid-cols-2 gap-6">
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <h2 className="font-display text-lg font-bold text-slate-950">Android (Chrome / Edge)</h2>
          <ol className="space-y-2 text-sm text-slate-600 list-decimal list-inside">
            <li>Open this site in Chrome or Edge on your Android phone.</li>
            <li>Tap <strong>Install App</strong> above (or menu ⋮ → Add to Home screen).</li>
            <li>Open GovCareer from your home screen and tap <strong>Enable Push Alerts</strong>.</li>
          </ol>
        </div>
        <div className="bg-white border border-slate-200 rounded-2xl p-6 space-y-3">
          <h2 className="font-display text-lg font-bold text-slate-950">iPhone / iPad (Safari)</h2>
          <ol className="space-y-2 text-sm text-slate-600 list-decimal list-inside">
            <li>Open this site in <strong>Safari</strong> on iOS 16.4 or newer.</li>
            <li>Tap the <strong>Share</strong> icon → <strong>Add to Home Screen</strong>.</li>
            <li>Launch the GovCareer icon and tap <strong>Enable Push Alerts</strong>.</li>
          </ol>
        </div>
      </div>
    </div>
  );
};
