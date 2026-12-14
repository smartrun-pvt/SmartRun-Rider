import { useState } from 'react';
import { Bell, CheckCheck, ShieldCheck, CalendarClock, Wallet, Volume2 } from 'lucide-react';
import type { PartnerNotificationItem } from '../../lib/deliveryWorkflow';

export const INITIAL_NOTIFICATIONS: PartnerNotificationItem[] = [
  {
    id: 'notif-1',
    title: 'Sound & Vibration Alerts Ready',
    body: 'New delivery alerts will ring and vibrate automatically when your status is Online.',
    time: 'Today',
    category: 'alert',
    unread: true,
  },
  {
    id: 'notif-2',
    title: 'Upcoming Shift Reminder',
    body: 'Check My Shifts to confirm your Morning, Afternoon, or Evening time slots for the next 5 days.',
    time: 'Today',
    category: 'shift',
    unread: true,
  },
  {
    id: 'notif-3',
    title: 'Weekly Payout Settlement',
    body: 'Completed order earnings and customer tips settle directly to your verified bank account every Monday.',
    time: 'Yesterday',
    category: 'payout',
    unread: false,
  },
  {
    id: 'notif-4',
    title: 'KYC & Document Compliance',
    body: 'Keep your Driving License, Aadhaar, PAN, and Bank details up to date under Documents & KYC.',
    time: '2 days ago',
    category: 'kyc',
    unread: false,
  },
];

interface NotificationsPageProps {
  items?: PartnerNotificationItem[];
  onMarkAllRead?: () => void;
  onMarkRead?: (id: string) => void;
}

export function NotificationsPage({
  items: controlledItems,
  onMarkAllRead,
  onMarkRead,
}: NotificationsPageProps) {
  const [localItems, setLocalItems] = useState<PartnerNotificationItem[]>(INITIAL_NOTIFICATIONS);
  const items = controlledItems ?? localItems;
  const unreadCount = items.filter((n) => n.unread).length;

  const markAllRead = () => {
    if (onMarkAllRead) {
      onMarkAllRead();
    } else {
      setLocalItems((prev) => prev.map((item) => ({ ...item, unread: false })));
    }
  };

  const toggleItemRead = (id: string) => {
    if (onMarkRead) {
      onMarkRead(id);
    } else {
      setLocalItems((prev) =>
        prev.map((item) => (item.id === id ? { ...item, unread: false } : item))
      );
    }
  };

  const renderIcon = (category: PartnerNotificationItem['category']) => {
    switch (category) {
      case 'alert':
        return <Volume2 className="w-4 h-4 text-emerald-700" />;
      case 'shift':
        return <CalendarClock className="w-4 h-4 text-blue-700" />;
      case 'payout':
        return <Wallet className="w-4 h-4 text-[#8C5E35]" />;
      case 'kyc':
        return <ShieldCheck className="w-4 h-4 text-slate-700" />;
    }
  };

  return (
    <div className="max-w-2xl mx-auto space-y-4 pt-1">
      <div className="flex items-center justify-between px-1">
        <span className="text-xs font-medium text-slate-500">
          {unreadCount > 0 ? `${unreadCount} unread notifications` : 'All caught up'}
        </span>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={markAllRead}
            className="min-h-[36px] inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 hover:text-emerald-800 cursor-pointer"
          >
            <CheckCheck className="w-4 h-4" />
            <span>Mark all read</span>
          </button>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200/90 divide-y divide-slate-100 overflow-hidden shadow-xs">
        {items.map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => toggleItemRead(item.id)}
            className={`w-full p-4 flex items-start gap-3.5 text-left transition cursor-pointer ${
              item.unread ? 'bg-emerald-50/35 hover:bg-emerald-50/60' : 'bg-white hover:bg-slate-50'
            }`}
          >
            <div className="w-9 h-9 rounded-xl bg-slate-100 flex items-center justify-center shrink-0 mt-0.5">
              {renderIcon(item.category)}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="text-sm font-semibold text-slate-900 truncate">{item.title}</p>
                <span className="text-[11px] text-slate-400 shrink-0">{item.time}</span>
              </div>
              <p className="text-xs text-slate-600 mt-1 leading-relaxed">{item.body}</p>
            </div>
          </button>
        ))}

        {items.length === 0 && (
          <div className="p-8 text-center space-y-2">
            <Bell className="w-6 h-6 text-slate-400 mx-auto" />
            <p className="text-sm font-medium text-slate-600">No notifications yet</p>
          </div>
        )}
      </div>
    </div>
  );
}
