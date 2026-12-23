import { useEffect, useState } from 'react';
import { Send, Loader2, CheckCircle2, AlertCircle } from 'lucide-react';
import { ApiError, getRiderAccessToken, riderApi } from '../lib/apiClient';

interface SupportTicketRow {
  id: string;
  category: string;
  subject: string;
  description: string;
  status: string;
  created_at: string;
}

const CATEGORIES: Array<{ value: 'order' | 'payout' | 'account' | 'safety' | 'general'; label: string }> = [
  { value: 'order', label: 'Order / Delivery' },
  { value: 'payout', label: 'Earnings / Payout' },
  { value: 'account', label: 'KYC / Account' },
  { value: 'safety', label: 'Safety / Emergency' },
  { value: 'general', label: 'General Help' },
];

export function SupportTicketPanel() {
  const isAuthed = Boolean(getRiderAccessToken());
  const [category, setCategory] = useState<'order' | 'payout' | 'account' | 'safety' | 'general'>('order');
  const [subject, setSubject] = useState<string>('');
  const [description, setDescription] = useState<string>('');
  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);

  useEffect(() => {
    if (!isAuthed) return;
    const controller = new AbortController();
    void riderApi
      .getSupportTickets(controller.signal)
      .then((res) => {
        if (Array.isArray(res.tickets)) {
          setTickets(res.tickets as unknown as SupportTicketRow[]);
        }
      })
      .catch(() => {
        // Keep panel usable even if history fetch fails
      });
    return () => controller.abort();
  }, [isAuthed]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isAuthed) {
      setFeedback({ type: 'err', text: 'Sign in with your partner phone number to raise a support ticket.' });
      return;
    }
    if (subject.trim().length < 3 || description.trim().length < 8) {
      setFeedback({ type: 'err', text: 'Enter a short subject and at least 8 characters describing the issue.' });
      return;
    }

    setIsSubmitting(true);
    setFeedback(null);
    try {
      const res = await riderApi.createSupportTicket({
        category,
        subject: subject.trim(),
        description: description.trim(),
      });
      if (res.ticket) {
        setTickets((prev) => [res.ticket as unknown as SupportTicketRow, ...prev]);
      }
      setSubject('');
      setDescription('');
      setFeedback({ type: 'ok', text: 'Support ticket raised. Our Kolkata dispatch team will respond shortly.' });
    } catch (err) {
      const msg = err instanceof ApiError ? err.message : 'Could not submit ticket right now.';
      setFeedback({ type: 'err', text: msg });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <div className="space-y-3 pt-2 border-t border-slate-100">
      <p className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
        Raise a Support Ticket
      </p>
      <form onSubmit={handleSubmit} className="space-y-2.5">
        <select
          aria-label="Ticket category"
          value={category}
          onChange={(e) => setCategory(e.target.value as typeof category)}
          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-400"
        >
          {CATEGORIES.map((c) => (
            <option key={c.value} value={c.value}>
              {c.label}
            </option>
          ))}
        </select>

        <input
          type="text"
          value={subject}
          onChange={(e) => setSubject(e.target.value)}
          placeholder="Short subject (e.g. Delay at Salt Lake hub)"
          maxLength={120}
          className="w-full min-h-[40px] px-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-400"
        />

        <textarea
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe your issue..."
          rows={2}
          maxLength={1500}
          className="w-full p-3 rounded-xl border border-slate-200 bg-white text-xs text-slate-900 focus:outline-none focus:border-slate-400 resize-none"
        />

        {feedback && (
          <div
            role={feedback.type === 'err' ? 'alert' : 'status'}
            className={`flex items-start gap-2 p-2.5 rounded-xl text-xs font-medium ${
              feedback.type === 'ok'
                ? 'bg-emerald-50 border border-emerald-200 text-emerald-800'
                : 'bg-red-50 border border-red-200 text-red-700'
            }`}
          >
            {feedback.type === 'ok' ? (
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0 mt-0.5 text-emerald-600" />
            ) : (
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-red-600" />
            )}
            <span>{feedback.text}</span>
          </div>
        )}

        <button
          type="submit"
          disabled={isSubmitting}
          className="w-full min-h-[42px] px-4 rounded-xl bg-slate-900 hover:bg-slate-800 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5 transition cursor-pointer"
        >
          {isSubmitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Send className="w-3.5 h-3.5" />}
          <span>{isSubmitting ? 'Submitting...' : 'Submit Ticket'}</span>
        </button>
      </form>

      {tickets.length > 0 && (
        <div className="space-y-1.5 max-h-28 overflow-y-auto pt-1">
          {tickets.slice(0, 3).map((t) => (
            <div key={t.id} className="p-2.5 rounded-xl bg-slate-50 border border-slate-200/80 text-xs flex items-center justify-between gap-2">
              <span className="truncate font-medium text-slate-800">{t.subject}</span>
              <span className="text-[10px] font-bold uppercase text-slate-500 shrink-0">
                {t.status.replace(/_/g, ' ')}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
