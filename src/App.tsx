/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect, useRef } from 'react';
import { Plus, Trash2, Bell, ExternalLink, RefreshCw, Play, BellRing, LineChart, X } from 'lucide-react';
import { formatDistanceToNow } from 'date-fns';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import {
  LineChart as RechartsLineChart,
  Line,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  Legend,
  ReferenceLine
} from 'recharts';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

type Monitor = {
  id: number;
  url: string;
  target_price: number | null;
  check_availability: number;
  current_price: number | null;
  is_available: number | null;
  status: string;
  last_checked: string | null;
  created_at: string;
  notify_push: number;
  email: string | null;
};

type Alert = {
  id: number;
  monitor_id: number;
  message: string;
  is_read: number;
  created_at: string;
  url: string;
  notify_push: number;
};

export default function App() {
  const [monitors, setMonitors] = useState<Monitor[]>([]);
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [url, setUrl] = useState('');
  const [targetPrice, setTargetPrice] = useState('');
  const [email, setEmail] = useState('');
  const [monitorType, setMonitorType] = useState<'price' | 'availability'>('price');
  const [notifyPush, setNotifyPush] = useState(false);
  const [loading, setLoading] = useState(false);
  const [activeTab, setActiveTab] = useState<'monitors' | 'alerts'>('monitors');
  const [historyModalOpen, setHistoryModalOpen] = useState(false);
  const [selectedMonitorHistory, setSelectedMonitorHistory] = useState<any[]>([]);
  const [selectedMonitorDetails, setSelectedMonitorDetails] = useState<Monitor | null>(null);
  const [confirmDialog, setConfirmDialog] = useState<{
    isOpen: boolean;
    message: string;
    onConfirm: () => void;
    onCancel: () => void;
  }>({
    isOpen: false,
    message: '',
    onConfirm: () => {},
    onCancel: () => {}
  });

  const confirmAction = (message: string): Promise<boolean> => {
    return new Promise((resolve) => {
      setConfirmDialog({
        isOpen: true,
        message,
        onConfirm: () => {
          setConfirmDialog(prev => ({ ...prev, isOpen: false }));
          resolve(true);
        },
        onCancel: () => {
          setConfirmDialog(prev => ({ ...prev, isOpen: false }));
          resolve(false);
        }
      });
    });
  };

  const seenAlerts = useRef<Set<number>>(new Set());
  const isFirstLoad = useRef(true);

  const fetchMonitors = async () => {
    const res = await fetch('/api/monitors');
    const data = await res.json();
    setMonitors(data);
  };

  const fetchAlerts = async () => {
    const res = await fetch('/api/alerts');
    const data: Alert[] = await res.json();
    setAlerts(data);

    if (isFirstLoad.current) {
      data.forEach(a => seenAlerts.current.add(a.id));
      isFirstLoad.current = false;
    } else {
      const newAlerts = data.filter(a => !seenAlerts.current.has(a.id));
      newAlerts.forEach(a => {
        seenAlerts.current.add(a.id);
        if (a.notify_push === 1 && 'Notification' in window && Notification.permission === 'granted') {
          new Notification('PriceWatch Alert', { 
            body: a.message
          });
        }
      });
    }
  };

  useEffect(() => {
    fetchMonitors();
    fetchAlerts();
    const interval = setInterval(() => {
      fetchMonitors();
      fetchAlerts();
    }, 10000);
    return () => clearInterval(interval);
  }, []);

  const handleAddMonitor = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!url) return;
    
    setLoading(true);
    try {
      const target = monitorType === 'price' && targetPrice ? parseFloat(targetPrice) : null;

      if (monitorType === 'price' && target !== null) {
        // Check current price
        const checkRes = await fetch('/api/check-price', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url })
        });
        
        if (checkRes.ok) {
          const { price, isAvailable } = await checkRes.json();
          if (price !== null) {
            if (price < target && isAvailable) {
              const proceed = await confirmAction(`The current price ($${price}) is already lower than your target price ($${target}). Do you still want to monitor this product?`);
              if (!proceed) {
                setLoading(false);
                return;
              }
            } else if (!isAvailable) {
              const proceed = await confirmAction(`This product is currently out of stock. Do you still want to monitor it?`);
              if (!proceed) {
                setLoading(false);
                return;
              }
            }
          } else {
            const proceed = await confirmAction(`We couldn't find the current price on this page. Do you still want to add it to your monitors?`);
            if (!proceed) {
              setLoading(false);
              return;
            }
          }
        } else {
          const errData = await checkRes.json().catch(() => ({}));
          const errMsg = errData.error || "We couldn't verify the current price of this product right now.";
          const proceed = await confirmAction(`${errMsg}\n\nDo you still want to add it to your monitors?`);
          if (!proceed) {
            setLoading(false);
            return;
          }
        }
      } else if (monitorType === 'availability') {
        const checkRes = await fetch('/api/check-price', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ url })
        });
        if (checkRes.ok) {
          const { isAvailable } = await checkRes.json();
          if (isAvailable) {
            const proceed = await confirmAction(`This product is already in stock. Do you still want to monitor it for availability?`);
            if (!proceed) {
              setLoading(false);
              return;
            }
          }
        }
      }

      await fetch('/api/monitors', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url,
          target_price: target,
          check_availability: monitorType === 'availability',
          notify_push: notifyPush,
          email: email || null
        })
      });
      setUrl('');
      setTargetPrice('');
      setEmail('');
      setNotifyPush(false);
      fetchMonitors();
    } catch (err) {
      console.error('Failed to add monitor:', err);
      alert('Failed to add monitor. Please try again.');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteMonitor = async (id: number) => {
    await fetch(`/api/monitors/${id}`, { method: 'DELETE' });
    fetchMonitors();
    fetchAlerts();
  };

  const handleResumeMonitor = async (id: number) => {
    await fetch(`/api/monitors/${id}/resume`, { method: 'POST' });
    fetchMonitors();
  };

  const handleViewHistory = async (monitor: Monitor) => {
    try {
      const res = await fetch(`/api/monitors/${monitor.id}/history`);
      if (res.ok) {
        const data = await res.json();
        setSelectedMonitorHistory(data);
        setSelectedMonitorDetails(monitor);
        setHistoryModalOpen(true);
      }
    } catch (err) {
      console.error('Failed to fetch history:', err);
    }
  };

  const handleMarkAlertRead = async (id: number) => {
    await fetch(`/api/alerts/${id}/read`, { method: 'POST' });
    fetchAlerts();
  };

  const unreadAlertsCount = alerts.filter(a => !a.is_read).length;

  return (
    <div className="min-h-screen bg-zinc-50 text-zinc-900 font-sans">
      <header className="bg-white border-b border-zinc-200 sticky top-0 z-10">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 h-16 flex items-center justify-between">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 bg-indigo-600 rounded-lg flex items-center justify-center text-white">
              <RefreshCw className="w-5 h-5" />
            </div>
            <h1 className="text-xl font-semibold tracking-tight">PriceWatch</h1>
          </div>
          <div className="flex gap-4">
            <button
              onClick={() => setActiveTab('monitors')}
              className={cn(
                "px-3 py-2 rounded-md text-sm font-medium transition-colors",
                activeTab === 'monitors' ? "bg-zinc-100 text-zinc-900" : "text-zinc-500 hover:text-zinc-900"
              )}
            >
              Monitors
            </button>
            <button
              onClick={() => setActiveTab('alerts')}
              className={cn(
                "px-3 py-2 rounded-md text-sm font-medium transition-colors relative flex items-center gap-2",
                activeTab === 'alerts' ? "bg-zinc-100 text-zinc-900" : "text-zinc-500 hover:text-zinc-900"
              )}
            >
              <Bell className="w-4 h-4" />
              Alerts
              {unreadAlertsCount > 0 && (
                <span className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 text-white text-[10px] font-bold flex items-center justify-center rounded-full">
                  {unreadAlertsCount}
                </span>
              )}
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-5xl mx-auto px-4 sm:px-6 lg:px-8 py-8">
        {activeTab === 'monitors' ? (
          <div className="space-y-8">
            <div className="bg-white p-6 rounded-2xl shadow-sm border border-zinc-200">
              <h2 className="text-lg font-medium mb-4">Add New Monitor</h2>
              <form onSubmit={handleAddMonitor} className="space-y-4">
                <div className="flex gap-6 mb-2">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="monitorType"
                      value="price"
                      checked={monitorType === 'price'}
                      onChange={() => setMonitorType('price')}
                      className="w-4 h-4 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-sm font-medium text-zinc-800">Monitor Price</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="radio"
                      name="monitorType"
                      value="availability"
                      checked={monitorType === 'availability'}
                      onChange={() => setMonitorType('availability')}
                      className="w-4 h-4 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span className="text-sm font-medium text-zinc-800">Monitor Availability</span>
                  </label>
                </div>

                <div>
                  <label className="block text-sm font-medium text-zinc-700 mb-1">Product URL</label>
                  <input
                    type="url"
                    required
                    value={url}
                    onChange={e => setUrl(e.target.value)}
                    placeholder="https://example.com/product/123"
                    className="w-full px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
                  />
                </div>
                <div className="flex flex-col sm:flex-row gap-4">
                  {monitorType === 'price' && (
                    <div className="flex-1">
                      <label className="block text-sm font-medium text-zinc-700 mb-1">Target Price ($)</label>
                      <input
                        type="number"
                        step="0.01"
                        required
                        value={targetPrice}
                        onChange={e => setTargetPrice(e.target.value)}
                        placeholder="e.g. 49.99"
                        className="w-full px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
                      />
                    </div>
                  )}
                  <div className="flex-1">
                    <label className="block text-sm font-medium text-zinc-700 mb-1">Email for Alerts (Optional)</label>
                    <input
                      type="email"
                      value={email}
                      onChange={e => setEmail(e.target.value)}
                      placeholder="your@email.com"
                      className="w-full px-4 py-2 bg-zinc-50 border border-zinc-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-indigo-500/20 focus:border-indigo-500 transition-all"
                    />
                  </div>
                </div>
                <div className="flex items-center gap-4">
                    <label className="flex items-center gap-2 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={notifyPush}
                        onChange={e => {
                          setNotifyPush(e.target.checked);
                          if (e.target.checked && 'Notification' in window && Notification.permission !== 'granted') {
                            Notification.requestPermission();
                          }
                        }}
                        className="w-5 h-5 rounded border-zinc-300 text-indigo-600 focus:ring-indigo-500"
                      />
                      <span className="text-sm font-medium text-zinc-700 flex items-center gap-1">
                        <BellRing className="w-4 h-4" /> Push Notification
                      </span>
                    </label>
                  </div>
                <button
                  type="submit"
                  disabled={loading || (monitorType === 'price' && !targetPrice)}
                  className="w-full sm:w-auto px-6 py-2.5 bg-zinc-900 text-white font-medium rounded-xl hover:bg-zinc-800 focus:outline-none focus:ring-2 focus:ring-zinc-900/20 disabled:opacity-50 disabled:cursor-not-allowed transition-all flex items-center justify-center gap-2"
                >
                  {loading ? <RefreshCw className="w-4 h-4 animate-spin" /> : <Plus className="w-4 h-4" />}
                  Start Monitoring
                </button>
              </form>
            </div>

            <div className="space-y-4">
              <h2 className="text-lg font-medium">Active Monitors</h2>
              {monitors.length === 0 ? (
                <div className="text-center py-12 bg-white rounded-2xl border border-zinc-200 border-dashed">
                  <p className="text-zinc-500">No monitors active. Add one above to get started.</p>
                </div>
              ) : (
                <div className="grid gap-4">
                  {monitors.map(monitor => (
                    <div key={monitor.id} className="bg-white p-5 rounded-2xl shadow-sm border border-zinc-200 flex flex-col sm:flex-row gap-4 justify-between items-start sm:items-center">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 mb-1">
                          <span className={cn(
                            "px-2 py-0.5 rounded-full text-xs font-medium",
                            monitor.status === 'active' ? "bg-emerald-100 text-emerald-700" :
                            monitor.status === 'alerted' ? "bg-amber-100 text-amber-700" :
                            "bg-zinc-100 text-zinc-700"
                          )}>
                            {monitor.status.toUpperCase()}
                          </span>
                          {monitor.last_checked && (
                            <span className="text-xs text-zinc-500">
                            Checked {formatDistanceToNow(new Date(monitor.last_checked + 'Z'), { addSuffix: true })}
                            </span>
                          )}
                        </div>
                        <a href={monitor.url} target="_blank" rel="noreferrer" className="text-sm font-medium text-indigo-600 hover:underline flex items-center gap-1 truncate max-w-full">
                          {new URL(monitor.url).hostname}
                          <ExternalLink className="w-3 h-3 flex-shrink-0" />
                        </a>
                        <div className="mt-2 flex flex-wrap gap-4 text-sm">
                          {monitor.target_price && (
                            <div className="flex flex-col">
                              <span className="text-zinc-500 text-xs">Target Price</span>
                              <span className="font-medium">${monitor.target_price.toFixed(2)}</span>
                            </div>
                          )}
                          {monitor.check_availability === 1 && (
                            <div className="flex flex-col">
                              <span className="text-zinc-500 text-xs">Availability</span>
                              <span className="font-medium">Monitored</span>
                            </div>
                          )}
                          {monitor.notify_push === 1 && (
                            <div className="flex flex-col">
                              <span className="text-zinc-500 text-xs">Push</span>
                              <span className="font-medium flex items-center gap-1"><BellRing className="w-3 h-3"/> Enabled</span>
                            </div>
                          )}
                          {monitor.email && (
                            <div className="flex flex-col">
                              <span className="text-zinc-500 text-xs">Email</span>
                              <span className="font-medium truncate max-w-[120px]" title={monitor.email}>{monitor.email}</span>
                            </div>
                          )}
                          <div className="w-px bg-zinc-200"></div>
                          <div className="flex flex-col">
                            <span className="text-zinc-500 text-xs">Current Price</span>
                            <span className="font-medium">{monitor.current_price ? `$${monitor.current_price.toFixed(2)}` : 'Unknown'}</span>
                          </div>
                          <div className="flex flex-col">
                            <span className="text-zinc-500 text-xs">Status</span>
                            <span className={cn("font-medium", monitor.is_available === 1 ? "text-emerald-600" : monitor.is_available === 0 ? "text-red-600" : "text-zinc-500")}>
                              {monitor.is_available === 1 ? 'In Stock' : monitor.is_available === 0 ? 'Out of Stock' : 'Unknown'}
                            </span>
                          </div>
                        </div>
                      </div>
                      <div className="flex items-center gap-2">
                        {monitor.status === 'alerted' && (
                          <button
                            onClick={() => handleResumeMonitor(monitor.id)}
                            className="p-2 text-zinc-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                            title="Resume Monitoring"
                          >
                            <Play className="w-5 h-5" />
                          </button>
                        )}
                        <button
                          onClick={() => handleViewHistory(monitor)}
                          className="p-2 text-zinc-500 hover:text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
                          title="View History"
                        >
                          <LineChart className="w-5 h-5" />
                        </button>
                        <button
                          onClick={() => handleDeleteMonitor(monitor.id)}
                          className="p-2 text-zinc-500 hover:text-red-600 hover:bg-red-50 rounded-lg transition-colors"
                          title="Delete Monitor"
                        >
                          <Trash2 className="w-5 h-5" />
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <h2 className="text-lg font-medium">Recent Alerts</h2>
            {alerts.length === 0 ? (
              <div className="text-center py-12 bg-white rounded-2xl border border-zinc-200 border-dashed">
                <p className="text-zinc-500">No alerts yet. We'll notify you when conditions are met.</p>
              </div>
            ) : (
              <div className="grid gap-3">
                {alerts.map(alert => (
                  <div 
                    key={alert.id} 
                    className={cn(
                      "p-4 rounded-xl border transition-all",
                      alert.is_read ? "bg-white border-zinc-200" : "bg-indigo-50/50 border-indigo-200"
                    )}
                  >
                    <div className="flex justify-between items-start gap-4">
                      <div>
                        <div className="flex items-center gap-2 mb-1">
                          {!alert.is_read && <span className="w-2 h-2 rounded-full bg-indigo-600"></span>}
                          <span className="text-xs text-zinc-500">
                            {formatDistanceToNow(new Date(alert.created_at + 'Z'), { addSuffix: true })}
                          </span>
                        </div>
                        <p className={cn("font-medium", !alert.is_read ? "text-zinc-900" : "text-zinc-700")}>
                          {alert.message}
                        </p>
                        <a href={alert.url} target="_blank" rel="noreferrer" className="text-sm text-indigo-600 hover:underline mt-1 inline-block">
                          View Product
                        </a>
                      </div>
                      {!alert.is_read && (
                        <button
                          onClick={() => handleMarkAlertRead(alert.id)}
                          className="text-xs font-medium text-indigo-600 hover:text-indigo-700 px-3 py-1.5 bg-white rounded-lg border border-indigo-200 hover:border-indigo-300 transition-colors"
                        >
                          Mark Read
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </main>

      {/* Custom Confirm Dialog */}
      {confirmDialog.isOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl max-w-md w-full p-6 animate-in fade-in zoom-in-95 duration-200">
            <h3 className="text-lg font-medium text-zinc-900 mb-2">Confirm Action</h3>
            <p className="text-zinc-600 mb-6 whitespace-pre-wrap">{confirmDialog.message}</p>
            <div className="flex justify-end gap-3">
              <button
                onClick={confirmDialog.onCancel}
                className="px-4 py-2 text-sm font-medium text-zinc-700 bg-zinc-100 hover:bg-zinc-200 rounded-xl transition-colors"
              >
                Cancel
              </button>
              <button
                onClick={confirmDialog.onConfirm}
                className="px-4 py-2 text-sm font-medium text-white bg-indigo-600 hover:bg-indigo-700 rounded-xl transition-colors shadow-sm"
              >
                Proceed
              </button>
            </div>
          </div>
        </div>
      )}

      {/* History Modal */}
      {historyModalOpen && selectedMonitorDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50 backdrop-blur-sm">
          <div className="bg-white rounded-2xl shadow-xl max-w-4xl w-full p-6 animate-in fade-in zoom-in-95 duration-200 max-h-[90vh] overflow-y-auto">
            <div className="flex justify-between items-start mb-6">
              <div>
                <h3 className="text-xl font-semibold text-zinc-900 mb-1">Price & Availability History</h3>
                <a href={selectedMonitorDetails.url} target="_blank" rel="noreferrer" className="text-sm text-indigo-600 hover:underline line-clamp-1">
                  {selectedMonitorDetails.url}
                </a>
              </div>
              <button
                onClick={() => setHistoryModalOpen(false)}
                className="p-2 text-zinc-400 hover:text-zinc-600 hover:bg-zinc-100 rounded-full transition-colors"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {selectedMonitorHistory.length === 0 ? (
              <div className="text-center py-12 text-zinc-500">
                No history data available yet.
              </div>
            ) : (
              <div className="h-[400px] w-full mt-4">
                <ResponsiveContainer width="100%" height="100%">
                  <RechartsLineChart
                    data={selectedMonitorHistory.map(h => ({
                      ...h,
                      timestamp: new Date(h.created_at + 'Z').getTime(),
                      price: h.price !== null ? h.price : undefined,
                      availability: h.is_available === 1 ? 'In Stock' : h.is_available === 0 ? 'Out of Stock' : 'Unknown'
                    }))}
                    margin={{ top: 5, right: 30, left: 20, bottom: 5 }}
                  >
                    <CartesianGrid strokeDasharray="3 3" vertical={false} stroke="#e4e4e7" />
                    <XAxis 
                      dataKey="timestamp" 
                      type="number"
                      domain={['dataMin', 'dataMax']}
                      tick={{ fontSize: 12, fill: '#71717a' }}
                      tickFormatter={(val) => {
                        const d = new Date(val);
                        return `${d.getMonth()+1}/${d.getDate()} ${d.getHours()}:${d.getMinutes().toString().padStart(2, '0')}`;
                      }}
                      minTickGap={30}
                    />
                    <YAxis 
                      yAxisId="left"
                      tick={{ fontSize: 12, fill: '#71717a' }}
                      tickFormatter={(val) => `$${val}`}
                      domain={['auto', 'auto']}
                    />
                    <YAxis 
                      yAxisId="right"
                      orientation="right"
                      tick={{ fontSize: 12, fill: '#71717a' }}
                      domain={[0, 1]}
                      ticks={[0, 1]}
                      tickFormatter={(val) => val === 1 ? 'In Stock' : 'Out'}
                    />
                    <Tooltip 
                      contentStyle={{ borderRadius: '8px', border: 'none', boxShadow: '0 4px 6px -1px rgb(0 0 0 / 0.1), 0 2px 4px -2px rgb(0 0 0 / 0.1)' }}
                      labelStyle={{ color: '#18181b', fontWeight: 600, marginBottom: '4px' }}
                      labelFormatter={(label) => new Date(label).toLocaleString()}
                      formatter={(value: any, name: string) => {
                        if (name === 'price') return [`$${value}`, 'Price'];
                        if (name === 'is_available') return [value === 1 ? 'In Stock' : value === 0 ? 'Out of Stock' : 'Unknown', 'Availability'];
                        return [value, name];
                      }}
                    />
                    <Legend wrapperStyle={{ paddingTop: '20px' }} />
                    {selectedMonitorDetails.target_price && (
                      <ReferenceLine yAxisId="left" y={selectedMonitorDetails.target_price} stroke="#10b981" strokeDasharray="3 3" label={{ position: 'insideTopLeft', value: 'Target', fill: '#10b981', fontSize: 12 }} />
                    )}
                    <Line 
                      yAxisId="left"
                      type="stepAfter" 
                      dataKey="price" 
                      name="price"
                      stroke="#4f46e5" 
                      strokeWidth={2}
                      dot={{ r: 3, fill: '#4f46e5', strokeWidth: 0 }}
                      activeDot={{ r: 5, strokeWidth: 0 }}
                      connectNulls
                    />
                    <Line 
                      yAxisId="right"
                      type="stepAfter" 
                      dataKey="is_available" 
                      name="is_available"
                      stroke="#f59e0b" 
                      strokeWidth={2}
                      dot={{ r: 3, fill: '#f59e0b', strokeWidth: 0 }}
                      activeDot={{ r: 5, strokeWidth: 0 }}
                    />
                  </RechartsLineChart>
                </ResponsiveContainer>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
