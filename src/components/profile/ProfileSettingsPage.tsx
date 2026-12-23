import { useState } from 'react';
import { Bell, Volume2, Vibrate, Navigation, Globe, CheckCircle2 } from 'lucide-react';
import {
  DEFAULT_PARTNER_SETTINGS,
  type PartnerAppSettings,
} from '../../lib/deliveryWorkflow';
import { PARTNER_LANGUAGE_OPTIONS } from '../../lib/kolkataHubs';
import { PWAInstallButton } from '../PWAInstallButton';

interface ProfileSettingsPageProps {
  settings?: PartnerAppSettings;
  onUpdateSettings?: (patch: Partial<PartnerAppSettings>) => void;
}

export function ProfileSettingsPage({
  settings: controlledSettings,
  onUpdateSettings,
}: ProfileSettingsPageProps) {
  const [localSettings, setLocalSettings] = useState<PartnerAppSettings>(DEFAULT_PARTNER_SETTINGS);
  const [savedNote, setSavedNote] = useState<string | null>(null);

  const settings = controlledSettings ?? localSettings;

  const updateSetting = (patch: Partial<PartnerAppSettings>, label: string) => {
    if (onUpdateSettings) {
      onUpdateSettings(patch);
    } else {
      setLocalSettings((prev) => ({ ...prev, ...patch }));
    }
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
            aria-checked={settings.pushAlerts}
            aria-label="Toggle order push alerts"
            onClick={() => updateSetting({ pushAlerts: !settings.pushAlerts }, 'Order push alerts')}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
              settings.pushAlerts ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                settings.pushAlerts ? 'translate-x-5' : 'translate-x-0'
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
            aria-checked={settings.orderSound}
            aria-label="Toggle order ringtone sound"
            onClick={() => updateSetting({ orderSound: !settings.orderSound }, 'Order ringtone')}
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
              settings.orderSound ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                settings.orderSound ? 'translate-x-5' : 'translate-x-0'
              }`}
            />
          </button>
        </div>

        {/* Vibration Alert */}
        <div className="p-4 flex items-center justify-between gap-4">
          <div className="flex items-start gap-3">
            <Vibrate className="w-4 h-4 text-slate-500 mt-0.5 shrink-0" />
            <div>
              <p className="text-sm font-semibold text-slate-900">Order Vibration Alert</p>
              <p className="text-xs text-slate-500 mt-0.5">
                Vibrate device immediately on incoming delivery requests
              </p>
            </div>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.orderVibration}
            aria-label="Toggle order vibration alert"
            onClick={() =>
              updateSetting({ orderVibration: !settings.orderVibration }, 'Order vibration')
            }
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
              settings.orderVibration ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                settings.orderVibration ? 'translate-x-5' : 'translate-x-0'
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
            aria-checked={settings.shiftReminders}
            aria-label="Toggle shift start reminders"
            onClick={() =>
              updateSetting({ shiftReminders: !settings.shiftReminders }, 'Shift reminders')
            }
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full p-0.5 transition-colors cursor-pointer ${
              settings.shiftReminders ? 'bg-emerald-600' : 'bg-slate-300'
            }`}
          >
            <span
              className={`inline-block h-6 w-6 rounded-full bg-white shadow-xs transition-transform ${
                settings.shiftReminders ? 'translate-x-5' : 'translate-x-0'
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
            value={settings.mapApp}
            onChange={(e) =>
              updateSetting(
                { mapApp: e.target.value as PartnerAppSettings['mapApp'] },
                'Navigation preference'
              )
            }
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
            value={settings.language}
            onChange={(e) =>
              updateSetting(
                { language: e.target.value as PartnerAppSettings['language'] },
                'App language'
              )
            }
            className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-slate-400"
          >
            {PARTNER_LANGUAGE_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Install App & Browser Push Permission */}
      <div className="bg-white rounded-2xl border border-slate-200/90 p-4 space-y-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <p className="text-sm font-semibold text-slate-900">Device Alerts & App Install</p>
            <p className="text-xs text-slate-500 mt-0.5">
              Enable browser push notifications or add SmartRun Rider to your home screen.
            </p>
          </div>
          {typeof window !== 'undefined' && 'Notification' in window && Notification.permission !== 'granted' && (
            <button
              type="button"
              onClick={() => {
                void Notification.requestPermission().then((perm) => {
                  setSavedNote(
                    perm === 'granted'
                      ? 'Browser notifications enabled'
                      : 'Notification permission not granted'
                  );
                });
              }}
              className="min-h-[38px] px-3 rounded-xl border border-slate-200 bg-slate-50 hover:bg-slate-100 text-slate-800 text-xs font-semibold shrink-0 cursor-pointer"
            >
              Allow Push
            </button>
          )}
        </div>
        <PWAInstallButton />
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
