import { useState } from 'react';
import { Trash2, AlertTriangle } from 'lucide-react';

interface AccountDeletePageProps {
  isLoggedIn: boolean;
  riderName: string;
  riderPhone: string;
  onConfirmDelete: (reason: string) => Promise<void> | void;
  onCancel: () => void;
}

const DELETE_REASONS = [
  'Taking a break from deliveries',
  'Switching to another mobile number',
  'Privacy or data preferences',
  'Other reason',
];

export function AccountDeletePage({
  isLoggedIn,
  riderName,
  riderPhone,
  onConfirmDelete,
  onCancel,
}: AccountDeletePageProps) {
  const [selectedReason, setSelectedReason] = useState<string>(DELETE_REASONS[0]);
  const [confirmText, setConfirmText] = useState<string>('');
  const [isDeleting, setIsDeleting] = useState<boolean>(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const canDelete = isLoggedIn && confirmText.trim().toUpperCase() === 'DELETE' && !isDeleting;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canDelete) return;
    setDeleteError(null);
    setIsDeleting(true);
    try {
      await onConfirmDelete(selectedReason);
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Could not delete account. Please try again.'
      );
    } finally {
      setIsDeleting(false);
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-5 pt-1">
      <div className="bg-white rounded-2xl border border-red-200/80 p-5 space-y-4">
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-xl bg-red-50 text-red-600 flex items-center justify-center shrink-0">
            <AlertTriangle className="w-5 h-5" />
          </div>
          <div>
            <h2 className="text-base font-semibold text-slate-900">Delete Partner Account</h2>
            <p className="text-xs text-slate-600 mt-1 leading-relaxed">
              Deleting your account permanently deactivates partner access for{' '}
              <span className="font-semibold text-slate-900">{riderName}</span> ({riderPhone}). Any
              unpaid balance will be settled to your verified bank account.
            </p>
          </div>
        </div>

        {!isLoggedIn ? (
          <div className="p-4 rounded-xl bg-slate-50 border border-slate-200 text-xs text-slate-600">
            You are currently viewing Demo mode and are not signed in to an active account. Sign in
            first if you wish to request account deletion.
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4 pt-1">
            <div className="space-y-2">
              <label
                htmlFor="delete-reason"
                className="block text-xs font-semibold text-slate-700"
              >
                Reason for leaving
              </label>
              <select
                id="delete-reason"
                value={selectedReason}
                onChange={(e) => setSelectedReason(e.target.value)}
                className="w-full min-h-[44px] px-3 py-2 rounded-xl border border-slate-200 bg-white text-sm text-slate-900 focus:outline-none focus:border-red-400"
              >
                {DELETE_REASONS.map((reason) => (
                  <option key={reason} value={reason}>
                    {reason}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-2">
              <label
                htmlFor="delete-confirm-input"
                className="block text-xs font-semibold text-slate-700"
              >
                Type <span className="font-mono text-red-600">DELETE</span> to confirm
              </label>
              <input
                id="delete-confirm-input"
                type="text"
                value={confirmText}
                onChange={(e) => setConfirmText(e.target.value)}
                placeholder="Type DELETE"
                autoComplete="off"
                className="w-full min-h-[44px] px-3.5 py-2 rounded-xl border border-slate-300 bg-white text-sm font-mono text-slate-900 focus:outline-none focus:border-red-500"
              />
            </div>

            {deleteError && (
              <div role="alert" className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs text-red-700 font-medium">
                {deleteError}
              </div>
            )}

            <div className="space-y-2.5 pt-2">
              <button
                type="submit"
                disabled={!canDelete}
                className="w-full min-h-[48px] px-4 py-3 rounded-xl bg-red-600 hover:bg-red-700 disabled:bg-slate-200 disabled:text-slate-400 text-white text-sm font-semibold flex items-center justify-center gap-2 transition cursor-pointer disabled:cursor-not-allowed"
              >
                <Trash2 className="w-4 h-4" />
                <span>{isDeleting ? 'Deleting Account...' : 'Delete Account Permanently'}</span>
              </button>

              <button
                type="button"
                onClick={onCancel}
                className="w-full min-h-[44px] px-4 py-2.5 rounded-xl border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-sm font-medium transition cursor-pointer"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
