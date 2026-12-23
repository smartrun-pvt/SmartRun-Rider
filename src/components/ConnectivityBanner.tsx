import { WifiOff, RefreshCw, AlertCircle } from 'lucide-react';

interface ConnectivityBannerProps {
  isOffline: boolean;
  errorMessage?: string | null;
  isRetrying?: boolean;
  onRetry?: () => void;
}

export function ConnectivityBanner({
  isOffline,
  errorMessage,
  isRetrying = false,
  onRetry,
}: ConnectivityBannerProps) {
  if (!isOffline && !errorMessage) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={`mb-3 rounded-2xl border px-3.5 py-2.5 flex items-center justify-between gap-3 text-xs ${
        isOffline
          ? 'bg-amber-50 border-amber-200 text-amber-900'
          : 'bg-red-50 border-red-200 text-red-900'
      }`}
    >
      <div className="flex items-center gap-2 min-w-0">
        {isOffline ? (
          <WifiOff className="w-4 h-4 shrink-0 text-amber-700" />
        ) : (
          <AlertCircle className="w-4 h-4 shrink-0 text-red-700" />
        )}
        <span className="font-medium leading-snug truncate">
          {isOffline
            ? 'No internet connection. Showing last loaded data.'
            : errorMessage}
        </span>
      </div>
      {onRetry && !isOffline && (
        <button
          type="button"
          onClick={onRetry}
          disabled={isRetrying}
          className="shrink-0 inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white border border-red-200 text-red-800 font-semibold hover:bg-red-100 disabled:opacity-50 transition cursor-pointer"
        >
          <RefreshCw className={`w-3 h-3 ${isRetrying ? 'animate-spin' : ''}`} />
          <span>Retry</span>
        </button>
      )}
    </div>
  );
}
