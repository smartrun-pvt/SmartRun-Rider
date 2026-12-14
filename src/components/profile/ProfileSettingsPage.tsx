import { useState } from 'react';
import { Bell, Volume2, Navigation, Globe, CheckCircle2 } from 'lucide-react';

export function ProfileSettingsPage() {
  const [pushAlerts, setPushAlerts] = useState<boolean>(true);
  const [orderSound, setOrderSound] = useState<boolean>(true);
  const [shiftReminders, setShiftReminders] = useState<boolean>(true);
  const [mapApp, setMapApp] = useState<'google' | 'apple' | 'in_app'>('google');
  const [language, setLanguage] = useState<'en' | 'hi' | 'kn'>('en');
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const showSaved = (label: string) => {
    setSavedNote(`${label} updated`);
    window.setTimeout(() => {
      setSavedNote((prev) => (prev === `${label} updated` ? null : prev));
    }, 2200);
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5 pt-1">
      <div className="bg-white rounded-2xl border border-slate-200/90 divide-y divide-slate-100 overflow-hidden">
        {/* Push Notifications */}
        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Bell className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-slate-900">Order Push Alerts</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Receive instant alerts for nearby delivery assignments
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={pushAlerts}
            aria-label="Toggle order push alerts"
            onClick={() => {
              setPushAlerts((v) => !v);
              showSaved('Order push alerts');
            }}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
              pushAlerts ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                pushAlerts ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Loud Order Ringtone */}
        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Volume2 className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-slate-900">Order Ringtone Sound</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Play high-clarity chime when a new order arrives
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={orderSound}
            aria-label="Toggle order ringtone sound"
            onClick={() => {
              setOrderSound((v) => !v);
              showSaved('Order ringtone');
            }}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
              orderSound ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                orderSound ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Shift Reminders */}
        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Bell className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-slate-900">Shift Start Reminders</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Notify 15 minutes before a booked shift begins
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={shiftReminders}
            aria-label="Toggle shift start reminders"
            onClick={() => {
              setShiftReminders((v) => !v);
              showSaved('Shift reminders');
            }}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
              shiftReminders ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                shiftReminders ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>
      </div>

      {/* Navigation & Language Preferences */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 space-y-4">
        <div className="space-y-2">
          <label
            htmlFor="pref-nav-app"
            className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
          >
            <Navigation className="w-3.5 h-3.5 text-slate-500" />
            Preferred Navigation Map
          </label>
          <select
            id="pref-nav-app"
            value={mapApp}
            onChange={(e) => {
              setMapApp(e.target.value as 'google' | 'apple' | 'in_app');
              showSaved('Navigation preference');
            }}
            className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-slate-400"
          >
            <option value="google">Google Maps</option>
            <option value="apple">Apple Maps</option>
            <option value="in_app">In-App Route View</option>
          </select>
        </div>

        <div className="space-y-2">
          <label
            htmlFor="pref-language"
            className="text-xs font-semibold text-slate-700 flex items-center gap-1.5"
          >
            <Globe className="w-3.5 h-3.5 text-slate-500" />
            App Language
          </label>
          <select
            id="pref-language"
            value={language}
            onChange={(e) => {
              setLanguage(e.target.value as 'en' | 'hi' | 'kn');
              showSaved('App language');
            }}
            className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-slate-400"
          >
            <option value="en">English</option>
            <option value="hi">Hindi (हिन्दी)</option>
            <option value="kn">Kannada (ಕನ್ನಡ)</option>
          </select>
        </div>
      </div>

      {savedNote && (
        <div className="flex items-center gap-2 p-3 rounded-xl bg-slate-900 text-white text-xs font-medium">
          <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />
          <span>{savedNote}</span>
        </div>
      )}
    </div>
  );
}
