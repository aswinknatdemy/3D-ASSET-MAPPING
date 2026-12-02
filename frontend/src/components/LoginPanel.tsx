import React, { useState } from 'react';
import { MapPin, Lock, User, AlertCircle, ShieldCheck } from 'lucide-react';
import { officeMapService } from '../services/officeMap.service';
import type { AuthUser } from '../types/officeMap';

const JSON_FIXTURE_MODE = officeMapService.isJsonFixtureMode;

interface LoginPanelProps {
  onSuccess: (user: AuthUser) => void;
}

export const LoginPanel: React.FC<LoginPanelProps> = ({ onSuccess }) => {
  const [username, setUsername] = useState('admin');
  const [password, setPassword] = useState('admin123');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const getLoginErrorMessage = (err: unknown) => {
    if (JSON_FIXTURE_MODE) {
      return 'Failed to load local JSON fixture from /data/office-map-fixture.json.';
    }
    const status = (err as { response?: { status?: number } })?.response?.status;
    if (!status) {
      return 'Cannot reach backend server (port 8005). Make sure the Django backend is running.';
    }
    return 'Invalid credentials. Use one of the demo accounts below.';
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const user = await officeMapService.login(username, password);
      onSuccess(user);
    } catch (err) {
      setError(getLoginErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const quickLogin = async (u: string, p: string) => {
    setUsername(u);
    setPassword(p);
    setError('');
    setLoading(true);
    try {
      const user = await officeMapService.login(u, p);
      onSuccess(user);
    } catch (err) {
      setError(getLoginErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-100 flex items-center justify-center p-4">
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-2xl p-6 shadow-xl">
        <div className="flex items-center gap-3 mb-6">
          <div className="w-10 h-10 rounded-xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600">
            <MapPin className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-lg font-semibold text-slate-900">Office Space &amp; Asset Mapper</h1>
            <p className="text-xs text-slate-500">
              Vandmark ERP · {JSON_FIXTURE_MODE ? 'JSON Fixture Mode' : 'Test Module'}
            </p>
          </div>
        </div>

        {JSON_FIXTURE_MODE && (
          <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800">
            Live JSON testing: any login works. Data loads from{' '}
            <code className="font-mono">public/data/office-map-fixture.json</code>.
          </div>
        )}

        {error && (
          <div className="mb-4 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-3 py-2 text-xs text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Username</label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                placeholder="Enter username"
                required
              />
            </div>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full bg-white border border-slate-300 rounded-lg pl-9 pr-3 py-2 text-sm text-slate-900 focus:outline-none focus:border-indigo-500 focus:ring-2 focus:ring-indigo-100"
                placeholder="Enter password"
                required
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={loading}
            className="w-full bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white font-medium py-2 rounded-lg text-sm transition cursor-pointer shadow-sm"
          >
            {loading ? 'Signing in...' : 'Sign In'}
          </button>
        </form>

        <div className="mt-6 pt-5 border-t border-slate-200">
          <p className="text-[11px] uppercase tracking-wider text-slate-500 font-semibold mb-2.5 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-indigo-600" />
            Quick Role Switch (Demo Accounts)
          </p>
          <div className="grid grid-cols-3 gap-2">
            <button
              type="button"
              onClick={() => quickLogin('admin', 'admin123')}
              className="px-2.5 py-2 rounded-lg bg-slate-50 hover:bg-indigo-50 border border-slate-200 hover:border-indigo-300 text-left transition cursor-pointer"
            >
              <div className="text-xs font-semibold text-slate-900">Admin</div>
              <div className="text-[10px] text-slate-500">Full Edit</div>
            </button>
            <button
              type="button"
              onClick={() => quickLogin('hr', 'hr123')}
              className="px-2.5 py-2 rounded-lg bg-slate-50 hover:bg-emerald-50 border border-slate-200 hover:border-emerald-300 text-left transition cursor-pointer"
            >
              <div className="text-xs font-semibold text-slate-900">HR</div>
              <div className="text-[10px] text-slate-500">Seating Only</div>
            </button>
            <button
              type="button"
              onClick={() => quickLogin('viewer', 'viewer123')}
              className="px-2.5 py-2 rounded-lg bg-slate-50 hover:bg-amber-50 border border-slate-200 hover:border-amber-300 text-left transition cursor-pointer"
            >
              <div className="text-xs font-semibold text-slate-900">Viewer</div>
              <div className="text-[10px] text-slate-500">Read-Only</div>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
