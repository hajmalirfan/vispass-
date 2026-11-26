import { useEffect, useState } from 'react';
import type { FC } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Activity, ChevronDown, ChevronUp, Search, Trash2, Loader2, ShieldCheck } from 'lucide-react';
import { api, getUser } from '../../services/api';

interface AdminUser {
  id: number;
  email: string;
  role: string;
}

interface DailyActivity {
  date: string;
  users: number;
  applications: number;
  entries: number;
}

interface ActivityLog {
  id: string;
  action: string;
  user_email: string;
  role: string;
  detail: string;
  timestamp: string;
}

interface ActivityResponse {
  daily_activity: DailyActivity[];
  recent_activity: ActivityLog[];
}

export const AdminUsersPage: FC = () => {
  const [searchParams] = useSearchParams();
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [activity, setActivity] = useState<ActivityResponse | null>(null);
  const [query, setQuery] = useState('');
  const [loading, setLoading] = useState(true);
  const [activityLoading, setActivityLoading] = useState(true);
  const [activityError, setActivityError] = useState('');
  const [showActivityLog, setShowActivityLog] = useState(searchParams.get('activity') === 'show');
  const [errorMsg, setErrorMsg] = useState('');
  const [successMsg, setSuccessMsg] = useState('');
  const [removingId, setRemovingId] = useState<number | null>(null);
  const me = getUser();

  const load = () => {
    setLoading(true);
    setErrorMsg('');
    api<AdminUser[]>('/admin/users')
      .then(setUsers)
      .catch((err: Error) => setErrorMsg(err.message))
      .finally(() => setLoading(false));
  };

  useEffect(load, []);

  useEffect(() => {
    api<ActivityResponse>('/admin/activity')
      .then(setActivity)
      .catch((err: Error) => setActivityError(err.message))
      .finally(() => setActivityLoading(false));
  }, []);

  const handleRemove = async (u: AdminUser) => {
    if (u.id === me?.id) return;
    if (!window.confirm(`Remove user ${u.email}? This cannot be undone.`)) return;
    setRemovingId(u.id);
    setErrorMsg('');
    setSuccessMsg('');
    try {
      const data = await api<{ message: string }>(`/admin/users/${u.id}`, { method: 'DELETE' });
      setSuccessMsg(data.message);
      setUsers((prev) => prev.filter((x) => x.id !== u.id));
    } catch (err: unknown) {
      setErrorMsg(err instanceof Error ? err.message : 'Remove failed.');
    } finally {
      setRemovingId(null);
    }
  };

  const filtered = users.filter(
    (u) =>
      u.email.toLowerCase().includes(query.toLowerCase()) ||
      u.role.toLowerCase().includes(query.toLowerCase())
  );
  const maximumActivity = Math.max(
    1,
    ...(activity?.daily_activity.flatMap((day) => [day.users, day.applications, day.entries]) ?? [])
  );
  const normalUserCount = users.filter((u) => u.role.toLowerCase() !== 'admin').length;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-xl font-bold text-gray-900">User Management</h1>
        <p className="text-sm text-gray-500 mt-1">Manage accounts and review normal user activity.</p>
      </div>

      {errorMsg && <div className="p-3 bg-red-50 border border-red-100 text-red-600 rounded-xl text-sm font-medium text-center">{errorMsg}</div>}
      {successMsg && <div className="p-3 bg-green-50 border border-green-100 text-green-600 rounded-xl text-sm font-medium text-center">{successMsg}</div>}

      <section className="bg-white rounded-2xl border border-gray-100 shadow-sm p-5 sm:p-6" aria-labelledby="activity-heading">
        <div className="flex flex-col sm:flex-row sm:items-start sm:justify-between gap-4 mb-5">
          <div>
            <div className="flex items-center gap-2">
              <Activity className="w-5 h-5 text-blue-600" />
              <h2 id="activity-heading" className="text-base font-bold text-gray-900">Normal user activity</h2>
            </div>
            <p className="text-sm text-gray-500 mt-1">
              {normalUserCount} non-admin accounts · activity over the last 14 days
            </p>
          </div>
          <button
            type="button"
            onClick={() => setShowActivityLog((visible) => !visible)}
            aria-expanded={showActivityLog}
            className="inline-flex items-center justify-center gap-2 self-start bg-blue-600 hover:bg-blue-700 text-white text-sm font-semibold px-4 py-2.5 rounded-xl transition-colors"
          >
            <Activity className="w-4 h-4" />
            {showActivityLog ? 'Hide activity log' : 'Show activity log'}
            {showActivityLog ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
          </button>
        </div>

        {activityError && (
          <div className="p-3 mb-4 bg-red-50 border border-red-100 text-red-600 rounded-xl text-sm">{activityError}</div>
        )}
        {activityLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-gray-500 text-sm font-medium">
            <Loader2 className="w-5 h-5 animate-spin" /> Loading user activity...
          </div>
        ) : activity ? (
          <>
            <div className="grid grid-cols-3 gap-3 mb-5">
              {[
                { label: 'New accounts', color: 'bg-blue-500', key: 'users' as const },
                { label: 'Applications', color: 'bg-violet-500', key: 'applications' as const },
                { label: 'Gate entries', color: 'bg-emerald-500', key: 'entries' as const },
              ].map((metric) => (
                <div key={metric.key} className="flex items-center gap-2 text-xs text-gray-600">
                  <span className={`w-2.5 h-2.5 rounded-sm ${metric.color}`} aria-hidden="true" />
                  {metric.label}
                </div>
              ))}
            </div>
            {activity.daily_activity.length > 0 ? (
              <div className="overflow-x-auto pb-2">
                <div className="min-w-[620px]">
                  <div className="h-44 flex items-end gap-2 border-b border-l border-gray-100 px-2">
                    {activity.daily_activity.map((day) => (
                      <div
                        key={day.date}
                        className="flex-1 h-full flex items-end justify-center gap-1 group"
                        title={`${day.date}: ${day.users} new accounts, ${day.applications} applications, ${day.entries} gate entries`}
                        aria-label={`${day.date}: ${day.users} new accounts, ${day.applications} applications, ${day.entries} gate entries`}
                      >
                        {[
                          { value: day.users, color: 'bg-blue-500' },
                          { value: day.applications, color: 'bg-violet-500' },
                          { value: day.entries, color: 'bg-emerald-500' },
                        ].map((bar, index) => (
                          <span
                            key={index}
                            className={`w-2.5 sm:w-3 rounded-t-sm ${bar.color} transition-opacity group-hover:opacity-75`}
                            style={{ height: `${Math.max(bar.value ? 4 : 0, (bar.value / maximumActivity) * 100)}%` }}
                          />
                        ))}
                      </div>
                    ))}
                  </div>
                  <div className="flex gap-2 px-2 pt-2">
                    {activity.daily_activity.map((day) => (
                      <span key={day.date} className="flex-1 text-center text-[10px] text-gray-400">
                        {new Date(`${day.date}T00:00:00`).toLocaleDateString(undefined, { day: 'numeric' })}
                      </span>
                    ))}
                  </div>
                </div>
              </div>
            ) : (
              <p className="py-10 text-center text-sm text-gray-400">No activity recorded in this period.</p>
            )}
          </>
        ) : null}

        {showActivityLog && (
          <div className="mt-5 border-t border-gray-100 pt-5">
            <h3 className="text-sm font-bold text-gray-900 mb-3">Recent application activity</h3>
            {activity?.recent_activity.length ? (
              <div className="divide-y divide-gray-100">
                {activity.recent_activity.map((item) => (
                  <div key={item.id} className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 py-3 first:pt-0">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-gray-800">{item.action}</p>
                      <p className="text-xs text-gray-500 mt-0.5 truncate">
                        {item.user_email || 'Account unavailable'} · {item.role} · {item.detail}
                      </p>
                    </div>
                    <time dateTime={item.timestamp} className="text-xs text-gray-400 shrink-0">
                      {new Date(item.timestamp).toLocaleString()}
                    </time>
                  </div>
                ))}
              </div>
            ) : (
              <p className="py-6 text-center text-sm text-gray-400">
                {activityLoading ? 'Loading activity log...' : 'No recent application activity.'}
              </p>
            )}
          </div>
        )}
      </section>

      <div className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden">
        <div className="p-4 border-b border-gray-100">
          <div className="relative max-w-sm">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by email or role..."
              className="w-full pl-9 pr-4 py-2.5 border border-gray-200 rounded-xl text-sm focus:outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/10"
            />
          </div>
        </div>

        {loading ? (
          <div className="flex items-center justify-center gap-2 py-16 text-gray-500 text-sm font-medium">
            <Loader2 className="w-5 h-5 animate-spin" /> Loading users...
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-gray-400 uppercase tracking-wide border-b border-gray-100">
                  <th className="px-5 py-3 font-semibold">ID</th>
                  <th className="px-5 py-3 font-semibold">Email</th>
                  <th className="px-5 py-3 font-semibold">Role</th>
                  <th className="px-5 py-3 font-semibold text-right">Action</th>
                </tr>
              </thead>
              <tbody>
                {filtered.map((u) => (
                  <tr key={u.id} className="border-b border-gray-50 last:border-0 hover:bg-gray-50/60">
                    <td className="px-5 py-3 text-gray-500 font-medium">#{u.id}</td>
                    <td className="px-5 py-3 font-semibold text-gray-900">
                      <span className="inline-flex items-center gap-2">
                        {u.email}
                        {u.id === me?.id && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-full">
                            <ShieldCheck className="w-3 h-3" /> YOU
                          </span>
                        )}
                      </span>
                    </td>
                    <td className="px-5 py-3">
                      <span className="text-xs font-bold px-2.5 py-1 rounded-full bg-gray-100 text-gray-700">{u.role}</span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <button
                        onClick={() => handleRemove(u)}
                        disabled={u.id === me?.id || removingId === u.id}
                        title={u.id === me?.id ? 'You cannot remove yourself' : `Remove ${u.email}`}
                        className="inline-flex items-center gap-1.5 text-xs font-bold px-3 py-2 rounded-lg text-red-600 hover:bg-red-50 border border-red-100 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        {removingId === u.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Trash2 className="w-3.5 h-3.5" />}
                        Remove
                      </button>
                    </td>
                  </tr>
                ))}
                {filtered.length === 0 && (
                  <tr>
                    <td colSpan={4} className="px-5 py-10 text-center text-gray-400 font-medium">No users found.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
};

export default AdminUsersPage;
