import { useCallback, useEffect, useState } from 'react';
import { CheckCheck } from 'lucide-react';
import type { NotificationItem } from '../shared/types.ts';
import { ApiError } from '../lib/api.ts';
import { formatRelativeTime } from '../lib/format.ts';
import { useAuth } from '../context/AuthContext.tsx';
import type { AppRoute } from '../components/WorkspaceLayout.tsx';

interface NotificationsPageProps {
  onNavigate: (route: AppRoute, param?: string) => void;
}

export function NotificationsPage({ onNavigate }: NotificationsPageProps) {
  const { apiFetch, refreshUnread } = useAuth();
  const [items, setItems] = useState<NotificationItem[]>([]);
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<{ notifications: NotificationItem[] }>('/api/notifications');
      setItems(res.notifications);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to load notifications.');
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    void load();
  }, [load]);

  const markRead = async (item: NotificationItem) => {
    if (!item.isRead) {
      await apiFetch(`/api/notifications/${item.id}/read`, { method: 'PATCH' });
      setItems((prev) => prev.map((n) => (n.id === item.id ? { ...n, isRead: true } : n)));
      void refreshUnread();
    }
    if (item.complaintRefCode) {
      onNavigate('track', item.complaintRefCode);
    }
  };

  const markAllRead = async () => {
    await apiFetch('/api/notifications/read-all', { method: 'POST' });
    setItems((prev) => prev.map((n) => ({ ...n, isRead: true })));
    void refreshUnread();
  };

  const visible = unreadOnly ? items.filter((n) => !n.isRead) : items;
  const unreadCount = items.filter((n) => !n.isRead).length;

  return (
    <div className="max-w-3xl space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold text-[#0B192C]">Notification centre</h1>
          <p className="mt-1 text-sm text-[#475569]">
            Updates on submissions, team assignments, status changes, duplicate links, and citizen
            verification.
          </p>
        </div>

        <div className="flex items-center gap-3">
          <div className="inline-flex p-1 bg-[#E8EEF5] rounded-md">
            <button
              type="button"
              onClick={() => setUnreadOnly(false)}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm whitespace-nowrap ${
                !unreadOnly ? 'bg-white text-[#0B192C] shadow-xs' : 'text-[#475569]'
              }`}
            >
              All ({items.length})
            </button>
            <button
              type="button"
              onClick={() => setUnreadOnly(true)}
              className={`px-3 py-1.5 text-xs font-medium rounded-sm whitespace-nowrap ${
                unreadOnly ? 'bg-white text-[#0B192C] shadow-xs' : 'text-[#475569]'
              }`}
            >
              Unread ({unreadCount})
            </button>
          </div>
          {unreadCount > 0 && (
            <button
              type="button"
              onClick={() => void markAllRead()}
              className="inline-flex items-center gap-1.5 text-xs font-medium text-[#1D4ED8] hover:underline whitespace-nowrap"
            >
              <CheckCheck className="w-4 h-4" />
              <span>Mark all read</span>
            </button>
          )}
        </div>
      </div>

      {error && (
        <div role="alert" className="p-3.5 text-sm text-[#991B1B] bg-[#FEF2F2] border border-[#FECACA] rounded-md">
          {error}
        </div>
      )}

      <div className="bg-white border border-[#E2E8F0] rounded-lg divide-y divide-[#E2E8F0]">
        {loading ? (
          <p className="p-8 text-sm text-[#64748B]">Loading notifications...</p>
        ) : visible.length === 0 ? (
          <p className="p-10 text-center text-sm text-[#64748B]">
            {unreadOnly ? 'You are caught up — no unread notifications.' : 'No notifications yet.'}
          </p>
        ) : (
          visible.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => void markRead(item)}
              className={`w-full text-left px-5 py-4 hover:bg-[#F8FAFC] transition-colors space-y-1 ${
                !item.isRead ? 'bg-[#EFF6FF]/60' : ''
              }`}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <p className={`text-sm ${!item.isRead ? 'font-semibold text-[#0B192C]' : 'font-medium text-[#334155]'}`}>
                  {item.title}
                  {!item.isRead ? ' · Unread' : ''}
                </p>
                <span className="text-xs text-[#64748B] tabular-nums">
                  {formatRelativeTime(item.createdAt)}
                </span>
              </div>
              <p className="text-xs text-[#475569] leading-relaxed">{item.message}</p>
            </button>
          ))
        )}
      </div>
    </div>
  );
}
