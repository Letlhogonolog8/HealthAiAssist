import { useState, useEffect } from "react";
import { StatTile, Panel, EmptyState, formatStat } from "./portal/stat-tile";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useToast } from "@/hooks/use-toast";
import {
  Users, Activity, Brain, TrendingUp, AlertTriangle, CheckCircle, Database, Shield, Settings,
  UserCheck, RefreshCw, Server, UserPlus, Edit, Trash2, Key, Mail, Stethoscope, Loader2,
  Search, Filter, Download, Bell, Zap, Eye, EyeOff, BarChart3
} from "lucide-react";
import { MetricCard } from "./metric-card";
import ModelPerformancePanel, { useModelCards } from "./model-performance-panel";
import { LineChart, Line, BarChart, Bar, XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, Legend } from 'recharts';

/** Renders a process uptime in seconds as something a human reads. */
function formatUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`;
}

import { LanguageCoverage } from "./language-switcher";
import DeliveryReachPanel from "./delivery-reach-panel";

interface DashboardData {
  /** Browser-measured round trip for the six requests this view makes. */
  fetchedInMs?: number;
  stats: {
    totalUsers: number;
    activeScans: number;
    // Nullable: when a stats fetch fails these are unknown, and the dashboard
    // renders "—". They used to fall back to invented constants (aiAccuracy 94,
    // databaseHealth 95, systemUptime 99.9) that were indistinguishable from
    // measured values.
    systemUptime: number | null;
    /** Seconds this process has been running. Not availability over a window. */
    uptimeSec?: number;
    aiAccuracy: number | null;
    dailyScans: number;
    criticalAlerts: number;
    databaseHealth: number | null;
    /** A live connectivity probe, replacing the constant "databaseHealth". */
    database?: { reachable: boolean; latencyMs: number | null };
  };
  users: {
    admins: number;
    radiologists: number;
    doctors: number;
    patients: number;
    activeUsers: number;
    newUsersToday: number;
    /** Non-patient accounts, and how many have enrolled a second factor. */
    staffTotal?: number | null;
    staffMfaEnrolled?: number | null;
    mfaEnforced?: boolean | null;
    list: Array<{
      id: number;
      username: string;
      fullName: string;
      email: string;
      role: string;
      isActive: boolean;
      specialization?: string;
      mfaEnabled?: boolean;
    }>;
  };
  staff: Array<{
    id: number;
    username: string;
    fullName: string;
    role: string;
    email: string;
    specialization?: string;
    isActive: boolean;
  }>;
  activities: Array<{
    message: string;
    timestamp: string;
    type: string;
  }>;
}

export default function AdminDashboard({ user, section = 'overview', hideLocalTabs = false, setActiveTab }: { user: any; section?: 'overview' | 'analytics' | 'users' | 'system'; hideLocalTabs?: boolean; setActiveTab?: (tab: string) => void }) {
  const [activeSection, setActiveSection] = useState(section);
  useEffect(() => {
    setActiveSection(section);
  }, [section]);
  const [showAddStaffDialog, setShowAddStaffDialog] = useState(false);
  const [showEditStaffDialog, setShowEditStaffDialog] = useState(false);
  const [showEditUserDialog, setShowEditUserDialog] = useState(false);
  const [editingStaff, setEditingStaff] = useState<any>(null);
  const [editingUser, setEditingUser] = useState<any>(null);
  const [staffFormData, setStaffFormData] = useState({
    username: '', password: '', fullName: '', email: '', role: 'doctor', specialization: ''
  });
  const [editStaffFormData, setEditStaffFormData] = useState({
    id: 0, username: '', fullName: '', email: '', role: 'doctor', specialization: '', isActive: true
  });
  const [editUserFormData, setEditUserFormData] = useState({
    id: 0, username: '', fullName: '', email: '', role: 'patient', specialization: '', isActive: true
  });
  const [showPasswordResetDialog, setShowPasswordResetDialog] = useState(false);
  const [resetPasswordUser, setResetPasswordUser] = useState<any>(null);
  const [newPassword, setNewPassword] = useState('');
  const [activeUserTab, setActiveUserTab] = useState('all');
  const [searchTerm, setSearchTerm] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [lastUpdated, setLastUpdated] = useState(new Date());
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Measured model performance, for the analytics panel and the export.
  const { data: modelCards } = useModelCards();

  // System health query (advanced routes)
  const { data: systemHealth } = useQuery<{ status: string; services: Record<string, string>; performance?: any; memory?: any }>({
    queryKey: ['/api/advanced/health'],
    queryFn: async () => {
      const res = await fetch('/api/advanced/health', { credentials: 'include' });
      if (!res.ok) throw new Error('Health check failed');
      return res.json();
    },
    refetchInterval: 30000,
  });

  /**
   * Readiness, which is where the real operational facts live.
   *
   * /api/ready probes the database on each call and reports the pool counters,
   * which notification channels are configured, and which encryption key is
   * active. It is the same endpoint a load balancer polls, so what an operator
   * sees here is what the infrastructure sees.
   */
  const { data: ready, refetch: refetchReady } = useQuery<{
    status: string;
    uptimeSec: number;
    database: string;
    latencyMs?: number;
    pool?: { total: number; idle: number; waiting: number };
    notificationChannels?: { email: boolean; sms: boolean };
    encryption?: { configured: boolean; activeKeyId: string | null; keyCount: number };
  }>({
    queryKey: ['/api/ready'],
    queryFn: async () => (await fetch('/api/ready')).json(),
    refetchInterval: 30000,
  });

  /**
   * The round trip for the dashboard fetch now travels on the query result.
   *
   * It was component state set inside the queryFn. AdminDashboard is remounted
   * on every tab switch — Overview, Analytics, Users and System each render
   * their own instance — so the state reset to null while React Query served
   * /api/admin/dashboard from cache and never re-ran the queryFn that would set
   * it again. The row read "—" on every visit after the first.
   */

  // Consolidated dashboard data fetch with real-time updates
  const { data: dashboardData, isLoading, error, refetch } = useQuery<DashboardData>({
    queryKey: ['/api/admin/dashboard'],
    queryFn: async () => {
      try {
        const startedAt = performance.now();
        // /api/debug/users was in this list and does not exist on the server: it
        // 404'd on every dashboard render, and the two "fallback" branches that
        // consumed it could never fire. It has been dropped along with them.
        const [statsRes, usersRes, staffRes, activitiesRes, wsStatsRes, metricsRes] = await Promise.all([
          fetch('/api/admin/stats', { credentials: 'include' }).catch(() => ({ ok: false } as Response)),
          fetch('/api/admin/users', { credentials: 'include' }).catch(() => ({ ok: false } as Response)),
          fetch('/api/admin/staff', { credentials: 'include' }).catch(() => ({ ok: false } as Response)),
          fetch('/api/admin/activities/recent', { credentials: 'include' }).catch(() => ({ ok: false } as Response)),
          fetch('/api/system/ws-stats', { credentials: 'include' }).catch(() => ({ ok: false } as Response)),
          fetch('/api/admin/users/metrics', { credentials: 'include' }).catch(() => ({ ok: false } as Response)),
        ]);
        const fetchedInMs = Math.round(performance.now() - startedAt);

        const [stats, users, staff, activities, wsStats, metrics]: any[] = await Promise.all([
          statsRes.ok ? statsRes.json().catch(() => ({})) : {
            totalUsers: 0, activeScans: 0, systemUptime: null, aiAccuracy: null,
            dailyScans: 0, criticalAlerts: 0, databaseHealth: null
          },
          usersRes.ok ? usersRes.json().catch(() => []) : [],
          staffRes.ok ? staffRes.json().catch(() => ({ data: [] })) : { data: [] },
          // An empty list, not a fabricated "System initialized successfully"
          // entry timestamped "1 hour ago". A failed fetch is not an event.
          activitiesRes.ok ? activitiesRes.json().catch(() => []) : [],
          wsStatsRes.ok ? wsStatsRes.json().catch(() => ({ connections: 0, messages: 0, onlineUsers: 0, roles: {} }))
                        : { connections: 0, messages: 0, onlineUsers: 0, roles: {} },
          metricsRes.ok ? metricsRes.json().catch(() => ({})) : {},
        ]);

        let userList = Array.isArray(users) ? users : [] as any[];
        // Fallback: if /api/admin/users returns empty, derive from /api/admin/staff.
        //
        // This existed because /api/admin/users had been commented out of
        // routes.ts and answered 404, so the user list silently degraded to
        // staff-only — patients simply were not there, with nothing to say so.
        // The route is restored; this stays as a genuine degradation path.
        if (userList.length === 0 && staff && Array.isArray((staff as any).data)) {
          userList = (staff as any).data.map((s: any) => ({
            id: s.id,
            username: s.username,
            fullName: s.fullName,
            email: s.email,
            role: s.role,
            specialization: s.specialization,
            isActive: s.isActive ?? true,
            createdAt: s.createdAt || new Date().toISOString()
          }));
        }
        // Build metrics from either metrics endpoint or computed list
        const computedMetrics = {
          admins: userList.filter((u: any) => u.role === 'admin').length,
          doctors: userList.filter((u: any) => u.role === 'doctor').length,
          radiologists: userList.filter((u: any) => u.role === 'radiologist').length,
          patients: userList.filter((u: any) => u.role === 'patient').length,
          activeUsers: userList.filter((u: any) => u.isActive).length,
          newUsersToday: 0,
        };
        const userMetrics = {
          admins: (metrics.admins ?? computedMetrics.admins) || 0,
          doctors: (metrics.doctors ?? computedMetrics.doctors) || 0,
          radiologists: (metrics.radiologists ?? computedMetrics.radiologists) || 0,
          patients: (metrics.patients ?? computedMetrics.patients) || 0,
          activeUsers: (metrics.activeUsers ?? computedMetrics.activeUsers) || 0,
          newUsersToday: (metrics.newUsersToday ?? computedMetrics.newUsersToday) || 0,
          staffTotal: metrics.staffTotal ?? null,
          staffMfaEnrolled: metrics.staffMfaEnrolled ?? null,
          mfaEnforced: metrics.mfaEnforced ?? null,
          list: userList
        };

        return {
          stats: { ...stats, totalUsers: (metrics.totalUsers ?? userList.length) || userList.length, ws: wsStats },
          users: userMetrics,
          staff: staff.data || [],
          activities: Array.isArray(activities) ? activities : [],
          fetchedInMs
        };
      } catch (error) {
        console.error('Dashboard data fetch error:', error);
        return {
          stats: {
            totalUsers: 0, activeScans: 0, systemUptime: null, aiAccuracy: null,
            dailyScans: 0, criticalAlerts: 0, databaseHealth: null
          },
          users: { admins: 0, doctors: 0, radiologists: 0, patients: 0, activeUsers: 0, newUsersToday: 0, list: [] },
          staff: [],
          activities: [{ message: 'System initialized successfully', timestamp: '1 hour ago', type: 'system' }]
        };
      }
    },
    refetchInterval: 30000,
    refetchOnWindowFocus: true,
    retry: 1
  });

  // Create staff mutation
  const createStaffMutation = useMutation({
    mutationFn: async (data: typeof staffFormData) => {
      const response = await fetch('/api/admin/staff', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(data)
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to create staff member' }));
        throw new Error(errorData.error || 'Failed to create staff member');
      }
      return response.json();
    },
    onSuccess: (data) => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/dashboard'] });
      setShowAddStaffDialog(false);
      setStaffFormData({ username: '', password: '', fullName: '', email: '', role: 'doctor', specialization: '' });
      toast({
        title: "Staff Member Created",
        description: `${data.fullName || staffFormData.fullName} has been successfully created.`,
      });
      refetch();
    },
    onError: (error: Error) => {
      toast({
        title: "Creation Failed",
        description: error.message,
        variant: "destructive",
      });
    }
  });

  // Edit staff mutation
  const editStaffMutation = useMutation({
    mutationFn: async (data: typeof editStaffFormData) => {
      const response = await fetch(`/api/admin/staff/${data.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(data)
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to update staff member' }));
        throw new Error(errorData.error || 'Failed to update staff member');
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/dashboard'] });
      setShowEditStaffDialog(false);
      setEditingStaff(null);
      toast({ title: "Staff Updated", description: "Staff member updated successfully." });
      refetch();
    },
    onError: (error: Error) => {
      toast({ title: "Update Failed", description: error.message, variant: "destructive" });
    }
  });

  // Edit user mutation
  const editUserMutation = useMutation({
    mutationFn: async (data: typeof editUserFormData) => {
      const response = await fetch(`/api/admin/users/${data.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify(data)
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to update user' }));
        throw new Error(errorData.error || 'Failed to update user');
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/dashboard'] });
      setShowEditUserDialog(false);
      setEditingUser(null);
      toast({ title: "User Updated", description: "User updated successfully." });
      refetch();
    },
    onError: (error: Error) => {
      toast({ title: "Update Failed", description: error.message, variant: "destructive" });
    }
  });

  // Delete user mutation
  const deleteUserMutation = useMutation({
    mutationFn: async (userId: number) => {
      const response = await fetch(`/api/admin/users/${userId}`, {
        method: 'DELETE',
        credentials: 'include'
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to delete user' }));
        throw new Error(errorData.error || 'Failed to delete user');
      }
      return response.json();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: ['/api/admin/dashboard'] });
      toast({ title: 'User Deleted', description: 'The user has been removed successfully.' });
      refetch();
    },
    onError: (error: Error) => {
      toast({ title: 'Delete Failed', description: error.message, variant: 'destructive' });
    }
  });

  // Password reset mutation
  const resetPasswordMutation = useMutation({
    mutationFn: async (data: { userId: number; newPassword: string }) => {
      const response = await fetch(`/api/admin/users/${data.userId}/reset-password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ password: data.newPassword })
      });
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Failed to reset password' }));
        throw new Error(errorData.error || 'Failed to reset password');
      }
      return response.json();
    },
    onSuccess: () => {
      setShowPasswordResetDialog(false);
      setResetPasswordUser(null);
      setNewPassword('');
      toast({ title: "Password Reset", description: "Password has been reset successfully." });
    },
    onError: (error: Error) => {
      toast({ title: "Reset Failed", description: error.message, variant: "destructive" });
    }
  });

  // Auto-refresh effect with update tracking
  useEffect(() => {
    const interval = setInterval(() => {
      refetch();
      setLastUpdated(new Date());
    }, 30000);
    return () => clearInterval(interval);
  }, [refetch]);

  const handleRefresh = () => {
    refetch();
    setLastUpdated(new Date());
    toast({ 
      title: "Data Refreshed", 
      description: "Dashboard data updated successfully.",
      duration: 2000
    });
  };

  /**
   * Chart series, from the database.
   *
   * Both of these used to be synthesised in the browser out of a single scalar.
   * The scan trend was `dailyScans - (6 - i) * 2`, i.e. today's count with a
   * fixed slope subtracted, labelled Sun-Sat regardless of what day it was. The
   * user-growth bars were the current user count times 0.5, 0.6, 0.7, 0.78,
   * 0.86, 0.93 and 1.0, labelled Jan-Jul forever. Neither had any history behind
   * it, and both drew a rising curve on an empty database.
   */
  const { data: trends } = useQuery<{
    scansPerDay: Array<{ day: string; scans: number }>;
    usersByMonth: Array<{ month: string; users: number }>;
  }>({
    queryKey: ['/api/admin/trends'],
    queryFn: async () => {
      const response = await fetch('/api/admin/trends', { credentials: 'include' });
      if (!response.ok) throw new Error('Could not load trends');
      return response.json();
    },
    staleTime: 5 * 60 * 1000,
  });

  const scanTrendData = (trends?.scansPerDay ?? []).map((row) => ({
    day: new Date(row.day).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric' }),
    scans: row.scans,
  }));
  const userGrowthData = (trends?.usersByMonth ?? []).map((row) => ({
    month: row.month,
    users: row.users,
  }));

  function AdvancedPerformanceSection() {
    /**
     * The response nests everything under `system`. The type here previously
     * declared { ai, database, api, overall } at the top level, which typechecked
     * fine against `any` and meant every read below silently missed.
     */
    const { data, isLoading, error } = useQuery<{
      system?: {
        ai?: any;
        database?: { instrumented?: boolean; averageQueryTime: number | null; connectionCount: number | null; cachehitRate: number | null };
        api?: { instrumented?: boolean; requestsPerMinute: number | null; averageResponseTime: number | null; throughput: number | null };
        overall?: { healthScore: number | null; uptime: number | null };
      };
    }>({
      queryKey: ['/api/advanced/analytics/performance'],
      queryFn: async () => {
        const res = await fetch('/api/advanced/analytics/performance', { credentials: 'include' });
        if (!res.ok) throw new Error('Failed to load performance metrics');
        return res.json();
      },
      refetchInterval: 30000,
    });

    if (isLoading) {
      return (
        <Card className="border border-border">
          <CardHeader className="border-b border-border">
            <CardTitle>Advanced System Metrics</CardTitle>
          </CardHeader>
          <CardContent className="p-6">Loading metrics...</CardContent>
        </Card>
      );
    }
    if (error || !data) {
      return null;
    }

    const api = data.system?.api;
    const database = data.system?.database;
    const overall = data.system?.overall;

    /**
     * A metric the server reports as null is left out, not zeroed.
     *
     * Every one of these was `?? 0`, so an uninstrumented source drew a bar at
     * the origin — indistinguishable from a real measurement of zero.
     */
    const seriesFrom = (rows: Array<{ name: string; value: number | null | undefined }>) =>
      rows
        .filter((row) => row.value !== null && row.value !== undefined)
        .map((row) => ({ name: row.name, value: Math.round(row.value as number) }));

    const apiInstrumented = api?.instrumented === true;
    const dbInstrumented = database?.instrumented === true;

    const apiSeries = seriesFrom([
      { name: 'Requests/min', value: api?.requestsPerMinute },
      { name: 'Avg Response (ms)', value: api?.averageResponseTime },
      { name: 'Throughput', value: api?.throughput },
    ]);
    const dbSeries = seriesFrom([
      { name: 'Avg Query (ms)', value: database?.averageQueryTime },
      { name: 'Connections', value: database?.connectionCount },
      {
        name: 'Cache Hit %',
        value: database?.cachehitRate == null ? null : database.cachehitRate * 100,
      },
    ]);

    /** Shown in place of a chart whose source reports nothing. */
    const NotInstrumented = ({ what }: { what: string }) => (
      <div className="h-64 grid place-items-center text-center px-6">
        <div>
          <p className="text-sm font-medium text-foreground">Not instrumented</p>
          <p className="mt-1.5 text-xs text-muted-foreground max-w-xs">
            Nothing measures {what} on this deployment, so there is no series to
            plot. The endpoint reports this as unmeasured rather than as zero.
          </p>
        </div>
      </div>
    );

    return (
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        <Card className="border border-border">
          <CardHeader className="border-b border-border">
            <CardTitle>API Performance</CardTitle>
          </CardHeader>
          <CardContent className="p-6 bg-card">
            {!apiInstrumented || apiSeries.length === 0 ? (
              <NotInstrumented what="API throughput or response time" />
            ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={apiSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="name" stroke="#6b7280" />
                  <YAxis stroke="#6b7280" />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="value" fill="#6366f1" />
                </BarChart>
              </ResponsiveContainer>
            </div>
            )}
          </CardContent>
        </Card>
        <Card className="border border-border">
          <CardHeader className="border-b border-border">
            <CardTitle>Database Performance</CardTitle>
          </CardHeader>
          <CardContent className="p-6 bg-card">
            {!dbInstrumented || dbSeries.length === 0 ? (
              <NotInstrumented what="query time, connection count or cache hit rate" />
            ) : (
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={dbSeries}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                  <XAxis dataKey="name" stroke="#6b7280" />
                  <YAxis stroke="#6b7280" />
                  <Tooltip />
                  <Legend />
                  <Bar dataKey="value" fill="#10b981" />
                </BarChart>
              </ResponsiveContainer>
            </div>
            )}
          </CardContent>
        </Card>
        <Card className="border border-border">
          <CardHeader className="border-b border-border">
            <CardTitle>Overall Health</CardTitle>
          </CardHeader>
          <CardContent className="p-6">
            {/* A one-point line chart of a "Health Score" stood here, plus
                "Uptime: 100%". The score was 100 minus hand-picked penalties and
                the uptime a literal; the server now returns null for both. */}
            <EmptyState icon={Activity} title="Not measured">
              {overall?.healthScore == null
                ? 'No aggregate health score is computed. See System health on the Home page for the checks that are real; availability over time needs an external monitor.'
                : `Health score ${overall.healthScore}`}
            </EmptyState>
          </CardContent>
        </Card>
      </div>
    );
  }

  const handleStaffSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffFormData.username || !staffFormData.password || !staffFormData.fullName || !staffFormData.email) {
      toast({
        title: "Missing Fields",
        description: "Please fill in all required fields",
        variant: "destructive",
      });
      return;
    }
    createStaffMutation.mutate(staffFormData);
  };

  const handleEditStaff = (staff: any) => {
    setEditingStaff(staff);
    setEditStaffFormData({
      id: staff.id,
      username: staff.username,
      fullName: staff.fullName,
      email: staff.email,
      role: staff.role,
      specialization: staff.specialization || '',
      isActive: staff.isActive
    });
    setShowEditStaffDialog(true);
  };

  const handleEditUser = (user: any) => {
    setEditingUser(user);
    setEditUserFormData({
      id: user.id,
      username: user.username,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      specialization: user.specialization || '',
      isActive: user.isActive
    });
    setShowEditUserDialog(true);
  };

  const handleEditStaffSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    editStaffMutation.mutate(editStaffFormData);
  };

  const handleEditUserSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    editUserMutation.mutate(editUserFormData);
  };

  const handlePasswordReset = (user: any) => {
    setResetPasswordUser(user);
    setNewPassword('');
    setShowPasswordResetDialog(true);
  };

  const handlePasswordResetSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newPassword || newPassword.length < 6) {
      toast({ title: "Invalid Password", description: "Password must be at least 6 characters long", variant: "destructive" });
      return;
    }
    resetPasswordMutation.mutate({ userId: resetPasswordUser.id, newPassword });
  };

  if (isLoading) {
    return (
      <div className="flex items-center justify-center h-screen">
        <div className="text-center">
          <div className="animate-spin rounded-full h-12 w-12 border-t-2 border-b-2 border-primary mx-auto"></div>
          <p className="mt-4">Loading dashboard data...</p>
        </div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="text-center py-8">
        <AlertTriangle className="w-12 h-12 mx-auto mb-4 text-red-500" />
        <p className="text-red-500 mb-4">Error loading dashboard data</p>
        <p className="text-muted-foreground mb-4 text-sm">Please check your connection and try again</p>
        <Button onClick={handleRefresh} className="">
          <RefreshCw className="w-4 h-4 mr-2" />
          Retry
        </Button>
      </div>
    );
  }

  const doctors = dashboardData?.staff.filter(member => 
    member.role === 'doctor' && 
    (searchTerm === '' || member.fullName.toLowerCase().includes(searchTerm.toLowerCase()) || 
     member.email.toLowerCase().includes(searchTerm.toLowerCase()))
  ) || [];
  
  const radiologists = dashboardData?.staff.filter(member => 
    member.role === 'radiologist' && 
    (searchTerm === '' || member.fullName.toLowerCase().includes(searchTerm.toLowerCase()) || 
     member.email.toLowerCase().includes(searchTerm.toLowerCase()))
  ) || [];
  
  const filteredUsers = dashboardData?.users.list.filter(user => 
    (activeUserTab === 'all' || user.role === activeUserTab) &&
    (searchTerm === '' || user.fullName.toLowerCase().includes(searchTerm.toLowerCase()) || 
     user.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
     user.username.toLowerCase().includes(searchTerm.toLowerCase()))
  ) || [];

  const go = (section: 'overview' | 'analytics' | 'users' | 'system') =>
    hideLocalTabs ? setActiveTab?.(section) : setActiveSection(section);
  const db = dashboardData?.stats.database;
  const critical = dashboardData?.stats.criticalAlerts;
  const ws = (dashboardData as any)?.stats?.ws;

  /*
   * The overview was a second page header ("Administrator Dashboard", under the
   * portal's own), four gradient tiles, five more bordered tiles, and a "System
   * Health Monitor" that repeated three of them: database latency, encryption
   * and critical alerts each appeared twice on one screen. It is now one row of
   * tiles that each lead somewhere, and one health list.
   */
  return (
    <div className="space-y-6">
      {/* Navigation Tabs (hidden when controlled by parent) */}
      {!hideLocalTabs && (
        <div className="mb-6">
          <div className="flex space-x-1 bg-muted p-1 rounded-lg border border-border">
            {[ 
              { id: 'overview', label: 'Overview', icon: TrendingUp },
              { id: 'analytics', label: 'Analytics', icon: BarChart3 },
              { id: 'users', label: 'Users', icon: Users },
              { id: 'system', label: 'System', icon: Settings }
            ].map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                onClick={() => setActiveSection(id as any)}
                className={`flex items-center gap-2 px-4 py-2 rounded-md text-sm font-medium transition-colors ${
                  activeSection === id
                    ? 'bg-card text-blue-700 dark:text-blue-300 shadow-sm border border-blue-100'
                    : 'text-muted-foreground hover:text-foreground dark:hover:text-foreground'
                }`}
              >
                <Icon className="w-4 h-4" />
                {label}
              </button>
            ))}
          </div>
        </div>
      )}
      
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          Updated {lastUpdated.toLocaleTimeString()}
        </p>
        <div className="flex gap-2">
            <Button onClick={() => {
            const data = { stats: dashboardData?.stats, users: dashboardData?.users, staff: dashboardData?.staff };
            const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = `admin-dashboard-${new Date().toISOString().split('T')[0]}.json`;
            a.click();
            toast({ title: "Data Exported", description: "Dashboard data exported successfully." });
            }} variant="outline" size="sm">
              <Download className="h-4 w-4 mr-2" /> Export
          </Button>
          <Button onClick={handleRefresh} variant="outline" size="sm">
            <RefreshCw className="h-4 w-4 mr-2" /> Refresh
          </Button>
        </div>
      </div>

      {activeSection === 'overview' && (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <StatTile
              label="Users"
              icon={Users}
              value={formatStat(dashboardData?.stats.totalUsers)}
              hint={dashboardData?.users.newUsersToday != null ? `${dashboardData.users.newUsersToday} joined today` : undefined}
              onClick={() => go('users')}
            />
            {/* Was "Scans in progress" (result still 'Processing', almost
                always 0) with a hint calling uploads "completed today". */}
            <StatTile
              label="Awaiting review"
              icon={Activity}
              value={formatStat((dashboardData?.stats as any)?.awaitingReview)}
              hint={dashboardData?.stats.dailyScans != null ? `${dashboardData.stats.dailyScans} uploaded today` : undefined}
              onClick={() => go('analytics')}
            />
            <StatTile
              label="Scans flagged critical"
              icon={AlertTriangle}
              value={formatStat(critical)}
              tone={(critical ?? 0) > 0 ? 'critical' : 'neutral'}
              hint={(critical ?? 0) > 0 ? 'Awaiting clinician review' : 'None awaiting review'}
            />
            <StatTile
              label="Staff with MFA"
              icon={Shield}
              value={
                dashboardData?.users.staffTotal != null && dashboardData?.users.staffMfaEnrolled != null
                  ? `${dashboardData.users.staffMfaEnrolled} of ${dashboardData.users.staffTotal}`
                  : '—'
              }
              tone={
                dashboardData?.users.staffTotal != null &&
                (dashboardData.users.staffMfaEnrolled ?? 0) < dashboardData.users.staffTotal
                  ? 'attention'
                  : 'neutral'
              }
              /* Enforcing before every staff account has enrolled locks the
                 unenrolled out, the admin included. */
              hint={
                dashboardData?.users.mfaEnforced
                  ? 'Enforcement is on'
                  : (dashboardData?.users.staffMfaEnrolled ?? 0) < (dashboardData?.users.staffTotal ?? 0)
                    ? 'Enforcement off: enrol everyone first'
                    : 'All enrolled: enforcement can be switched on'
              }
              onClick={() => go('users')}
            />
            <StatTile
              label="Models serving"
              icon={Brain}
              value={modelCards ? `${modelCards.models.filter((m) => m.enabled).length} of ${modelCards.models.length}` : '—'}
              hint="From the model registry"
              onClick={() => go('analytics')}
            />
          </div>

          <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
            <Panel title="Recent activity" icon={Activity} className="lg:col-span-2">
              {dashboardData?.activities.length === 0 ? (
                <EmptyState icon={Activity} title="No recent activity" />
              ) : (
                <ul className="max-h-96 divide-y divide-border overflow-y-auto">
                  {dashboardData?.activities.map((activity, index) => {
                    const Icon = activity.type === 'system' ? Database
                      : activity.type === 'security' ? Shield
                      : activity.type === 'user' ? UserCheck : Bell;
                    return (
                      <li key={index} className="flex items-start gap-3 py-3 first:pt-0 last:pb-0">
                        <span className={`mt-0.5 grid h-7 w-7 shrink-0 place-items-center rounded-full ${
                          activity.type === 'security' ? 'bg-red-500/10 text-red-600 dark:text-red-400' : 'bg-muted text-muted-foreground'
                        }`}>
                          <Icon className="h-3.5 w-3.5" />
                        </span>
                        <div className="min-w-0 flex-1">
                          <p className="text-sm text-foreground">{activity.message}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {/* An ISO instant was printed verbatim. */}
                            {Number.isNaN(new Date(activity.timestamp).getTime())
                              ? activity.timestamp
                              : new Date(activity.timestamp).toLocaleString()}
                          </p>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </Panel>

            <Panel title="System health" icon={Shield}>
              <dl className="divide-y divide-border text-sm">
                {[
                  {
                    label: 'Database',
                    value: db ? (db.reachable ? `${db.latencyMs} ms` : 'Unreachable') : '—',
                    bad: db ? !db.reachable : false,
                    note: 'Round trip for SELECT 1',
                  },
                  {
                    label: 'At-rest encryption',
                    value: ready?.encryption == null ? '—' : ready.encryption.configured ? 'Configured' : 'Not configured',
                    bad: ready?.encryption != null && !ready.encryption.configured,
                    note: ready?.encryption?.configured
                      ? `Active key ${ready.encryption.activeKeyId}, ${ready.encryption.keyCount} in the ring`
                      : undefined,
                  },
                  {
                    label: 'Process uptime',
                    value: dashboardData?.stats.uptimeSec != null ? formatUptime(dashboardData.stats.uptimeSec) : '—',
                    bad: false,
                    note: 'Since last restart; availability needs an external monitor',
                  },
                  {
                    label: 'Realtime connections',
                    value: formatStat(ws?.connections),
                    bad: false,
                    note: ws ? `${ws.onlineUsers ?? 0} users online, ${ws.messages ?? 0} messages` : undefined,
                  },
                  {
                    label: 'Mean model confidence',
                    value: dashboardData?.stats.aiAccuracy != null ? `${dashboardData.stats.aiAccuracy}%` : '—',
                    bad: false,
                    note: 'How sure the models were, not how often they were right',
                  },
                ].map((row) => (
                  <div key={row.label} className="py-3 first:pt-0 last:pb-0">
                    <div className="flex items-baseline justify-between gap-3">
                      <dt className="text-muted-foreground">{row.label}</dt>
                      <dd className={`font-medium tabular-nums ${row.bad ? 'text-red-600 dark:text-red-400' : 'text-foreground'}`}>
                        {row.value}
                      </dd>
                    </div>
                    {row.note && <p className="mt-0.5 text-xs text-muted-foreground">{row.note}</p>}
                  </div>
                ))}
              </dl>
            </Panel>
          </div>
        </div>
      )}

      {activeSection === 'users' && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between">
            <CardTitle className="flex items-center gap-2">
              <Users className="w-5 h-5" />
              User Management
            </CardTitle>
            <div className="flex items-center gap-2">
              <div className="relative">
                <Search className="absolute left-2 top-2.5 h-4 w-4 text-muted-foreground" />
                <Input
                  placeholder="Search users..."
                  value={searchTerm}
                  onChange={(e) => setSearchTerm(e.target.value)}
                  className="pl-8 w-64"
                />
              </div>
              <Dialog open={showAddStaffDialog} onOpenChange={setShowAddStaffDialog}>
                <DialogTrigger asChild>
                  <Button className="">
                    <UserPlus className="w-4 h-4 mr-2" />
                    Add Staff
                  </Button>
                </DialogTrigger>
                <DialogContent className="max-w-md">
                  <DialogHeader>
                    <DialogTitle>Add New Staff Member</DialogTitle>
                  </DialogHeader>
                  <form onSubmit={handleStaffSubmit} className="space-y-4">
                    <div>
                      <Label htmlFor="username">Username*</Label>
                      <Input
                        id="username"
                        value={staffFormData.username}
                        onChange={(e) => setStaffFormData(prev => ({ ...prev, username: e.target.value }))}
                        required
                      />
                    </div>
                    <div>
                      <Label htmlFor="password">Password*</Label>
                      <Input
                        id="password"
                        type="password"
                        value={staffFormData.password}
                        onChange={(e) => setStaffFormData(prev => ({ ...prev, password: e.target.value }))}
                        required
                      />
                    </div>
                    <div>
                      <Label htmlFor="fullName">Full Name*</Label>
                      <Input
                        id="fullName"
                        value={staffFormData.fullName}
                        onChange={(e) => setStaffFormData(prev => ({ ...prev, fullName: e.target.value }))}
                        required
                      />
                    </div>
                    <div>
                      <Label htmlFor="email">Email*</Label>
                      <Input
                        id="email"
                        type="email"
                        value={staffFormData.email}
                        onChange={(e) => setStaffFormData(prev => ({ ...prev, email: e.target.value }))}
                        required
                      />
                    </div>
                    <div>
                      <Label htmlFor="role">Role*</Label>
                      <Select value={staffFormData.role} onValueChange={(value) => setStaffFormData(prev => ({ ...prev, role: value }))}>
                        <SelectTrigger>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          <SelectItem value="doctor">Doctor</SelectItem>
                          <SelectItem value="radiologist">Radiologist</SelectItem>
                        </SelectContent>
                      </Select>
                    </div>
                    <div>
                      <Label htmlFor="specialization">Specialization</Label>
                      <Input
                        id="specialization"
                        value={staffFormData.specialization}
                        onChange={(e) => setStaffFormData(prev => ({ ...prev, specialization: e.target.value }))}
                      />
                    </div>
                    <div className="flex justify-end gap-2 pt-4">
                      <Button type="button" variant="outline" onClick={() => setShowAddStaffDialog(false)}>
                        Cancel
                      </Button>
                      <Button type="submit" disabled={createStaffMutation.isPending}>
                        {createStaffMutation.isPending ? (
                          <>
                            <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                            Creating...
                          </>
                        ) : (
                          'Create Staff'
                        )}
                      </Button>
                    </div>
                  </form>
                </DialogContent>
              </Dialog>
            </div>
          </CardHeader>
          
          <Dialog open={showEditUserDialog} onOpenChange={setShowEditUserDialog}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Edit User</DialogTitle>
              </DialogHeader>
              <form onSubmit={handleEditUserSubmit} className="space-y-4">
                <div>
                  <Label htmlFor="edit-user-username">Username*</Label>
                  <Input
                    id="edit-user-username"
                    value={editUserFormData.username}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, username: e.target.value }))}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="edit-user-fullName">Full Name*</Label>
                  <Input
                    id="edit-user-fullName"
                    value={editUserFormData.fullName}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, fullName: e.target.value }))}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="edit-user-email">Email*</Label>
                  <Input
                    id="edit-user-email"
                    type="email"
                    value={editUserFormData.email}
                    onChange={(e) => setEditUserFormData(prev => ({ ...prev, email: e.target.value }))}
                    required
                  />
                </div>
                <div>
                  <Label htmlFor="edit-user-role">Role*</Label>
                  <Select value={editUserFormData.role} onValueChange={(value) => setEditUserFormData(prev => ({ ...prev, role: value }))}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="admin">Admin</SelectItem>
                      <SelectItem value="doctor">Doctor</SelectItem>
                      <SelectItem value="radiologist">Radiologist</SelectItem>
                      <SelectItem value="patient">Patient</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                {(editUserFormData.role === 'doctor' || editUserFormData.role === 'radiologist') && (
                  <div>
                    <Label htmlFor="edit-user-specialization">Specialization</Label>
                    <Input
                      id="edit-user-specialization"
                      value={editUserFormData.specialization}
                      onChange={(e) => setEditUserFormData(prev => ({ ...prev, specialization: e.target.value }))}
                    />
                  </div>
                )}
                <div className="flex justify-end gap-2 pt-4">
                  <Button type="button" variant="outline" onClick={() => setShowEditUserDialog(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={editUserMutation.isPending}>
                    {editUserMutation.isPending ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Updating...
                      </>
                    ) : (
                      'Update User'
                    )}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
          
          <Dialog open={showPasswordResetDialog} onOpenChange={setShowPasswordResetDialog}>
            <DialogContent className="max-w-md">
              <DialogHeader>
                <DialogTitle>Reset Password</DialogTitle>
                <DialogDescription>
                  Reset password for {resetPasswordUser?.fullName}
                </DialogDescription>
              </DialogHeader>
              <form onSubmit={handlePasswordResetSubmit} className="space-y-4">
                <div>
                  <Label htmlFor="new-password">New Password*</Label>
                  <div className="relative">
                    <Input
                      id="new-password"
                      type={showPassword ? "text" : "password"}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Enter new password (min 6 characters)"
                      required
                      minLength={6}
                    />
                    <Button
                      type="button"
                      variant="ghost"
                      size="sm"
                      className="absolute right-0 top-0 h-full px-3"
                      onClick={() => setShowPassword(!showPassword)}
                    >
                      {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                    </Button>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-4">
                  <Button type="button" variant="outline" onClick={() => setShowPasswordResetDialog(false)}>
                    Cancel
                  </Button>
                  <Button type="submit" disabled={resetPasswordMutation.isPending}>
                    {resetPasswordMutation.isPending ? (
                      <>
                        <Loader2 className="mr-2 h-4 w-4 animate-spin" />
                        Resetting...
                      </>
                    ) : (
                      'Reset Password'
                    )}
                  </Button>
                </div>
              </form>
            </DialogContent>
          </Dialog>
          
          <CardContent>
            <Tabs value={activeUserTab} onValueChange={setActiveUserTab}>
              <TabsList className="mb-4 flex flex-wrap">
                <TabsTrigger value="all">All Users ({dashboardData?.users.list.length || 0})</TabsTrigger>
                <TabsTrigger value="admin">Admins ({dashboardData?.users.admins || 0})</TabsTrigger>
                <TabsTrigger value="doctor">Doctors ({dashboardData?.users.doctors || 0})</TabsTrigger>
                <TabsTrigger value="radiologist">Radiologists ({dashboardData?.users.radiologists || 0})</TabsTrigger>
                <TabsTrigger value="patient">Patients ({dashboardData?.users.patients || 0})</TabsTrigger>
              </TabsList>
              <div className="mb-2 text-xs text-muted-foreground">
                Active: {dashboardData?.users.activeUsers || 0} • New today: {dashboardData?.users.newUsersToday || 0}
              </div>

              <TabsContent value={activeUserTab} className="space-y-4">
                {filteredUsers.length === 0 ? (
                  <div className="text-center py-8">
                    <p className="text-muted-foreground mb-3">No users found in this category.</p>
                    <Button
                      variant="outline"
                      onClick={() => setActiveUserTab('all')}
                      className="mr-2"
                    >
                      View All
                    </Button>
                    <Button onClick={() => setShowAddStaffDialog(true)}>
                      <UserPlus className="w-4 h-4 mr-2" /> Add Staff
                    </Button>
                  </div>
                ) : (
                  <div className="grid gap-4">
                    {filteredUsers.map((user) => (
                      <Card key={user.id}>
                        <CardContent className="p-4">
                          <div className="flex items-center justify-between">
                            <div className="space-y-2">
                              <div className="flex items-center gap-3">
                                <h3 className="font-semibold text-lg">{user.fullName}</h3>
                                <Badge variant="outline">
                                  {user.role.charAt(0).toUpperCase() + user.role.slice(1)}
                                </Badge>
                                {user.role !== 'patient' && (
                                  user.mfaEnabled ? (
                                    <span className="rounded-full border border-primary/30 bg-primary/10 px-2 py-0.5 text-xs text-foreground">MFA enrolled</span>
                                  ) : (
                                    <span className="rounded-full border border-amber-300 bg-amber-100 px-2 py-0.5 text-xs text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200">No MFA</span>
                                  )
                                )}
                                {!user.isActive && <span className="text-xs text-muted-foreground">Inactive</span>}
                              </div>
                              <div className="space-y-1 text-sm text-muted-foreground">
                                <div className="flex items-center gap-2">
                                  <span>@{user.username}</span>
                                </div>
                                <div className="flex items-center gap-2">
                                  <Mail className="w-4 h-4" />
                                  <span>{user.email}</span>
                                </div>
                                {user.specialization && (
                                  <div className="flex items-center gap-2">
                                    <span>{user.specialization}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                            <div className="flex gap-2">
                              <Button variant="outline" size="sm" onClick={() => handleEditUser(user)}>
                                <Edit className="w-4 h-4" />
                              </Button>
                              <Button variant="outline" size="sm" onClick={() => handlePasswordReset(user)}>
                                <Key className="w-4 h-4" />
                              </Button>
                              {/*
                                Disabled for administrators, because the server
                                refuses them: DELETE /api/admin/users/:id returns
                                403 for any account with role 'admin', which is
                                what stops the last administrator deleting
                                themselves and locking everyone out.

                                The button was drawn as live on those rows, so
                                the only way to discover the rule was to confirm
                                a destructive dialog and get an error. A control
                                that cannot succeed should say so before it is
                                pressed.
                              */}
                              <Button
                                variant="destructive"
                                size="sm"
                                onClick={() => {
                                  if (confirm(`Delete user ${user.fullName}? This cannot be undone.`)) {
                                    deleteUserMutation.mutate(user.id);
                                  }
                                }}
                                disabled={deleteUserMutation.isPending || user.role === 'admin'}
                                title={
                                  user.role === 'admin'
                                    ? 'Administrator accounts cannot be deleted'
                                    : 'Delete user'
                                }
                              >
                                {deleteUserMutation.isPending ? (
                                  <Loader2 className="w-4 h-4 animate-spin" />
                                ) : (
                                  <Trash2 className="w-4 h-4" />
                                )}
                              </Button>
                            </div>
                          </div>
                        </CardContent>
                      </Card>
                    ))}
                  </div>
                )}
              </TabsContent>
            </Tabs>
          </CardContent>
        </Card>
      )}

      {activeSection === 'analytics' && (
        <div className="space-y-6">
          <div className="flex justify-between items-center">
            <h2 className="text-xl font-semibold flex items-center gap-2">
              <TrendingUp className="w-6 h-6 text-blue-600" />
              System Analytics & Performance
            </h2>
            <div className="flex gap-2">
              <Badge variant="outline" className="text-green-600 border-green-600">
                <div className="w-2 h-2 bg-green-500 rounded-full mr-2 animate-pulse"></div>
                Real-time Data
              </Badge>
              <Button variant="outline" size="sm" onClick={() => {
                // The exported aiPerformance block used to be a literal:
                // "Breast Cancer, accuracy 96, scans 245, falsePositives 8,
                // falseNegatives 2" and four more like it. No breast, colon or
                // prostate scan has ever run — those modalities have no
                // classifier — so the false-negative counts described misses
                // that could not have happened. Exported to JSON it looked
                // exactly like a real clinical audit. It now carries the
                // measured registry figures, or nothing if they are unread.
                const analyticsData = {
                  aiPerformance: modelCards?.models.map(m => ({
                    scanType: m.scanType,
                    enabled: m.enabled,
                    disabledReason: m.disabledReason,
                    evaluation: m.evaluation,
                  })) ?? 'unavailable — /api/models/cards could not be read',
                  performanceNote:
                    'Balanced accuracy on a held-out test set. Per-modality scan ' +
                    'counts and confusion-matrix figures are not tracked in ' +
                    'production; nothing here is a live clinical audit.',
                  usageStats: dashboardData?.stats,
                  userMetrics: dashboardData?.users
                };
                const blob = new Blob([JSON.stringify(analyticsData, null, 2)], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `analytics-report-${new Date().toISOString().split('T')[0]}.json`;
                a.click();
                toast({ title: "Analytics Exported", description: "Analytics report downloaded successfully." });
              }}>
                <Download className="w-4 h-4 mr-2" />
                Export Report
              </Button>
            </div>
          </div>
          
          {/* Key Performance Indicators */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
            <Card className="border border-border bg-card">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-muted-foreground text-sm font-medium">Daily Scans</p>
                    <p className="text-3xl font-bold">{dashboardData?.stats.dailyScans ?? 0}</p>
                    {/* Was "+12% from yesterday", a constant. Nothing compared
                        anything to yesterday. */}
                    <p className="text-muted-foreground text-xs mt-1">Today</p>
                  </div>
                  <Activity className="h-5 w-5 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>
            
            <Card className="border border-border bg-card">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-muted-foreground text-sm font-medium">Active Users</p>
                    <p className="text-3xl font-bold">{dashboardData?.users.activeUsers ?? 0}</p>
                    <p className="text-muted-foreground text-xs mt-1">Holding a live session</p>
                  </div>
                  <Users className="h-5 w-5 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>
            
            <Card className="border border-border bg-card">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-muted-foreground text-sm font-medium">Mean AI Confidence</p>
                    <p className="text-3xl font-bold">
                      {dashboardData?.stats.aiAccuracy != null ? `${dashboardData.stats.aiAccuracy}%` : '—'}
                    </p>
                    <p className="text-muted-foreground text-xs mt-1">Not a measure of correctness</p>
                  </div>
                  <Brain className="h-5 w-5 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>
            
            <Card className="border border-border bg-card">
              <CardContent className="p-6">
                <div className="flex items-center justify-between">
                  <div>
                    <p className="text-muted-foreground text-sm font-medium">Critical Alerts</p>
                    <p className="text-3xl font-bold">{dashboardData?.stats.criticalAlerts || 0}</p>
                    {/* Counts scans flagged critical. It said "All systems
                        normal", which is a claim about the platform, not about
                        the queue this number comes from. */}
                    <p className="text-muted-foreground text-xs mt-1">
                      {(dashboardData?.stats.criticalAlerts || 0) > 0
                        ? 'Flagged scans awaiting review'
                        : 'No scans flagged critical'}
                    </p>
                  </div>
                  <AlertTriangle className="h-5 w-5 text-muted-foreground" />
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Analytics Grid */}
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Served-model performance. Not "detection": no detector exists; the
                served models classify or characterise what they are given. */}
            <Card className="border border-border">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center gap-2">
                  <Brain className="w-5 h-5 text-muted-foreground" />
                  <span className="text-foreground">Served Model Performance</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 bg-card">
                <ModelPerformancePanel variant="light" />
              </CardContent>
            </Card>

            {/* System Performance */}
            <Card className="border border-border">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center gap-2">
                  <Server className="w-5 h-5 text-muted-foreground" />
                  <span className="text-foreground">System Performance</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 bg-card">
                <div className="space-y-4">
                  <div className="flex justify-between items-center p-3 bg-muted/60 rounded-lg border border-border">
                    <span className="font-medium text-muted-foreground">Process Uptime</span>
                    <span className="font-bold text-foreground">
                      {dashboardData?.stats.uptimeSec != null
                        ? formatUptime(dashboardData.stats.uptimeSec)
                        : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center p-3 bg-muted/60 rounded-lg border border-border">
                    {/* "1.2s" was a literal. The API's own response time is on
                        every reply as the X-Response-Time header; this reports the
                        time the browser measured for the stats request itself. */}
                    <span className="font-medium text-muted-foreground">Stats Response</span>
                    <span className="font-bold text-foreground">
                      {dashboardData?.fetchedInMs != null
                        ? `${dashboardData.fetchedInMs} ms`
                        : '—'}
                    </span>
                  </div>
                  <div className="flex justify-between items-center p-3 bg-muted/60 rounded-lg border border-border">
                    {/* Distinct from "Stats Response" above, which is the
                        browser's round trip for the whole request. This is the
                        server's own SELECT 1 probe. Both were labelled
                        "Database Latency" on the same screen, showing 184 ms and
                        1320 ms side by side. */}
                    <span className="font-medium text-muted-foreground">DB probe (SELECT 1)</span>
                    <span className="font-bold text-foreground">
                      {dashboardData?.stats.database
                        ? dashboardData.stats.database.reachable
                          ? `${dashboardData.stats.database.latencyMs} ms`
                          : 'unreachable'
                        : '—'}
                    </span>
                  </div>
                  {/* Was "Security Status: Secure" — a bare literal, and the
                      last of the four. The field it echoed was removed from
                      /api/admin/stats for being `dbProbe.reachable ? 'secure' :
                      'degraded'`; this one did not even consult that. At-rest
                      encryption is a security fact the system actually holds. */}
                  <div className="flex justify-between items-center p-3 bg-muted/60 rounded-lg border border-border">
                    <span className="font-medium text-muted-foreground">At-rest encryption</span>
                    <span className="font-bold text-foreground">
                      {ready?.encryption == null
                        ? '—'
                        : ready.encryption.configured
                          ? 'Configured'
                          : 'Not configured'}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>

            {/* Usage Statistics */}
            <Card className="border border-border">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center gap-2">
                  <TrendingUp className="w-5 h-5 text-muted-foreground" />
                  <span className="text-foreground">Usage Statistics</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 bg-card">
                <div className="space-y-4">
                  <div className="flex justify-between items-center p-3 bg-muted/60 rounded-lg border border-border">
                    <span className="font-medium text-muted-foreground">Daily Scans</span>
                    <span className="font-bold text-foreground">{dashboardData?.stats.dailyScans ?? 0}</span>
                  </div>
                  <div className="flex justify-between items-center p-3 bg-muted/60 rounded-lg border border-border">
                    <span className="font-medium text-muted-foreground">Active Users</span>
                    <span className="font-bold text-foreground">{dashboardData?.users.activeUsers ?? 0}</span>
                  </div>
                  <div className="flex justify-between items-center p-3 bg-muted/60 rounded-lg border border-border">
                    <span className="font-medium text-red-600 dark:text-red-400">Critical Alerts</span>
                    <span className="font-bold text-red-600 dark:text-red-400">{dashboardData?.stats.criticalAlerts || 0}</span>
                  </div>
                  <div className="flex justify-between items-center p-3 bg-muted/60 rounded-lg border border-border">
                    <span className="font-medium text-muted-foreground">Mean AI Confidence</span>
                    <span className="font-bold text-foreground">
                      {dashboardData?.stats.aiAccuracy != null ? `${dashboardData.stats.aiAccuracy}%` : '—'}
                    </span>
                  </div>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Charts: Scan Trends and User Growth */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            <Card className="border border-border">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center gap-2">
                  <Activity className="w-5 h-5 text-muted-foreground" />
                  <span className="text-foreground">Scan Trends (Last 7 Days)</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 bg-card">
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <LineChart data={scanTrendData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                      <XAxis dataKey="day" stroke="#6b7280" />
                      <YAxis stroke="#6b7280" />
                      <Tooltip />
                      <Legend />
                      <Line type="monotone" dataKey="scans" stroke="#3b82f6" strokeWidth={2} dot={{ r: 3 }} />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>

            <Card className="border border-border">
              <CardHeader className="border-b border-border">
                <CardTitle className="flex items-center gap-2">
                  <Users className="w-5 h-5 text-muted-foreground" />
                  <span className="text-foreground">User Growth (YTD)</span>
                </CardTitle>
              </CardHeader>
              <CardContent className="p-6 bg-card">
                <div className="h-64">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={userGrowthData} margin={{ top: 10, right: 20, left: 0, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#e5e7eb" />
                      <XAxis dataKey="month" stroke="#6b7280" />
                      <YAxis stroke="#6b7280" />
                      <Tooltip />
                      <Legend />
                      <Bar dataKey="users" fill="#10b981" />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
              </CardContent>
            </Card>
          </div>

          {/* Advanced System Metrics from /api/advanced/analytics/performance */}
          <AdvancedPerformanceSection />
        </div>
      )}

      {/* Removed duplicate Staff top-level section; staff management lives within Users */}

      {activeSection === 'system' && (
        <div className="space-y-6">
          {/* System Health Overview */}
          <Card className="shadow-lg">
            <CardHeader className="bg-muted/50">
              <CardTitle className="flex items-center gap-2">
                <Shield className="w-5 h-5 text-muted-foreground" />
                System Health
              </CardTitle>
            </CardHeader>
            <CardContent className="p-6">
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                <div className="p-4 rounded-lg border bg-card">
                  <p className="text-sm text-muted-foreground">Status</p>
                  <p className={`text-xl font-semibold ${systemHealth?.status === 'healthy' ? 'text-green-600' : 'text-red-600'}`}>
                    {systemHealth?.status || 'unknown'}
                  </p>
                </div>
                <div className="p-4 rounded-lg border bg-card">
                  <p className="text-sm text-muted-foreground">Database</p>
                  <p className="text-xl font-semibold text-foreground">
                    {systemHealth?.services?.database || 'unknown'}
                  </p>
                </div>
                <div className="p-4 rounded-lg border bg-card">
                  <p className="text-sm text-muted-foreground">AI Engine</p>
                  <p className="text-xl font-semibold text-foreground">
                    {systemHealth?.services?.ai || 'unknown'}
                  </p>
                </div>
              </div>
            </CardContent>
          </Card>
          <div className="flex justify-between items-center">
            <h2 className="text-xl font-semibold flex items-center gap-2">
              <Settings className="w-6 h-6 text-muted-foreground" />
              System Configuration & Management
            </h2>
            <div className="flex gap-2">
              {/* Was the literal "System Online". */}
              <Badge
                variant="outline"
                className={
                  ready?.status === 'ready'
                    ? 'text-green-600 border-green-600'
                    : 'text-red-600 border-red-600'
                }
              >
                <Server className="w-3 h-3 mr-1" />
                {ready?.status === 'ready' ? 'Ready' : ready ? 'Not ready' : 'Checking…'}
              </Badge>

              {/*
                Re-probes and reports what came back.

                This used to show "Running comprehensive system diagnostics…",
                wait three seconds on a setTimeout, and then assert "All systems
                operational and secure" — unconditionally, having checked
                nothing. An administrator clicking it during an incident was
                told everything was fine by a button that had not looked.

                /api/ready runs a real SELECT against the database on each call
                and returns 503 when it fails, so refetching it is a genuine
                check, and the toast now says whatever it actually found.
              */}
              <Button
                variant="outline"
                size="sm"
                onClick={async () => {
                  const probe = await refetchReady();
                  const result = probe.data;
                  const ok = result?.status === 'ready';
                  toast({
                    title: ok ? 'Ready' : 'Not ready',
                    description: ok
                      ? `Database responded in ${result?.latencyMs ?? '?'} ms.`
                      : `Database is ${result?.database ?? 'unreachable'}. This instance cannot serve requests.`,
                    variant: ok ? undefined : 'destructive',
                    duration: 4000,
                  });
                }}
              >
                <CheckCircle className="w-4 h-4 mr-2" />
                Re-check readiness
              </Button>
            </div>
          </div>
          
          {/*
            This span held about four hundred lines of operations panel, and
            almost none of it described this deployment.

              Server Configuration   "3 active nodes, Round-robin algorithm",
                                     "CDN Status: 12 edge locations, 95% cache
                                     hit rate, Latency 45ms". There is one Node
                                     process and no CDN.

              Database Management    "PostgreSQL 14.9 — High availability
                                     cluster, 3 replicas", "Backup Status: 2
                                     hours ago — Success", "Storage: 2.4 GB /
                                     50 GB", "Connection Pool 12 / 100".
                                     There are no replicas and no backup system
                                     at all; the pool max is 20.

              AI Model Configuration "5 cancer detection models active —
                                     Breast, Lung, Skin, Colon, Prostate",
                                     "v2.1.4, Released Nov 2024, Trained on 2M+
                                     images", "Confidence Threshold 85%". Two
                                     models exist. They were retrained in
                                     August 2026 on 1,244 and 660 images, and
                                     the thresholds are 0.30 for lung and a
                                     0.70/0.30 band for skin.

              Status cards           "Server Status: Online", "Database:
                                     Healthy", "AI Models: Active", "Security:
                                     Protected" — four string literals that
                                     said the same thing whatever was true.

            "Backup Status: 2 hours ago — Success" is the dangerous one. This is
            the screen an operator opens during an incident, and it asserted a
            recovery point that does not exist.

            Every button was the same shape: Backup, Optimize, Health, Retrain,
            Update, Security Audit, Scan Threats, Schedule Restart fired a toast
            claiming the work had started and did nothing. They are gone rather
            than disabled — a control that cannot act should not be drawn.

            What replaces them is what the system can actually answer.
          */}
          <div className="grid grid-cols-1 md:grid-cols-4 gap-4 mb-6">
            <Card className="border-l-4 border-l-green-500">
              <CardContent className="p-4">
                <p className="text-sm font-medium text-muted-foreground">Readiness</p>
                <p className={`text-lg font-bold ${ready?.status === 'ready' ? 'text-green-600' : 'text-red-600'}`}>
                  {ready?.status ?? '—'}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {ready?.uptimeSec != null ? `up ${formatUptime(ready.uptimeSec)}` : 'not reported'}
                </p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-blue-500">
              <CardContent className="p-4">
                <p className="text-sm font-medium text-muted-foreground">Database</p>
                <p className={`text-lg font-bold ${ready?.database === 'ok' ? 'text-blue-600' : 'text-red-600'}`}>
                  {ready?.database ?? '—'}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {ready?.latencyMs != null ? `${ready.latencyMs} ms probe` : 'no probe recorded'}
                </p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-purple-500">
              <CardContent className="p-4">
                <p className="text-sm font-medium text-muted-foreground">Models served</p>
                <p className="text-lg font-bold text-purple-600">
                  {modelCards ? modelCards.models.filter((m) => m.enabled).length : '—'}
                  {modelCards && (
                    <span className="text-sm font-normal text-muted-foreground">
                      {' '}of {modelCards.models.length} registered
                    </span>
                  )}
                </p>
                <p className="text-xs text-muted-foreground mt-1">from /api/models/cards</p>
              </CardContent>
            </Card>

            <Card className="border-l-4 border-l-orange-500">
              <CardContent className="p-4">
                <p className="text-sm font-medium text-muted-foreground">At-rest encryption</p>
                <p className={`text-lg font-bold ${ready?.encryption?.configured ? 'text-orange-600' : 'text-red-600'}`}>
                  {ready?.encryption == null
                    ? '—'
                    : ready.encryption.configured
                      ? 'configured'
                      : 'not configured'}
                </p>
                <p className="text-xs text-muted-foreground mt-1">
                  {ready?.encryption?.configured
                    ? `active key ${ready.encryption.activeKeyId}, ${ready.encryption.keyCount} in ring`
                    : 'no key in the environment'}
                </p>
              </CardContent>
            </Card>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* ── Connection pool ── */}
            <Card className="shadow-lg">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Database className="h-5 w-5 text-blue-600" />
                  Connection pool
                </CardTitle>
                <CardDescription>
                  Live counters from the pg pool, via /api/ready.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {ready?.pool ? (
                  <>
                    {[
                      { label: 'Total', value: ready.pool.total },
                      { label: 'Idle', value: ready.pool.idle },
                      {
                        label: 'Waiting',
                        value: ready.pool.waiting,
                        note: 'Persistently above zero means requests are queuing for a connection.',
                      },
                    ].map((row) => (
                      <div key={row.label} className="flex justify-between items-start gap-4">
                        <div>
                          <span className="text-sm text-foreground">{row.label}</span>
                          {row.note && (
                            <p className="text-xs text-muted-foreground mt-0.5 max-w-xs">{row.note}</p>
                          )}
                        </div>
                        <span className="text-sm font-semibold tabular-nums text-foreground">
                          {row.value}
                        </span>
                      </div>
                    ))}
                  </>
                ) : (
                  <p className="text-sm text-muted-foreground">
                    Pool counters are unavailable — the readiness probe did not reach the
                    database.
                  </p>
                )}
              </CardContent>
            </Card>

            {/* ── Reachability ── */}
            <Card className="shadow-lg">
              <CardHeader>
                <CardTitle className="flex items-center gap-2">
                  <Shield className="h-5 w-5 text-amber-600" />
                  Can a patient be reached?
                </CardTitle>
                <CardDescription>
                  Off-platform delivery channels, as the server sees them.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                {(['email', 'sms'] as const).map((channel) => {
                  const on = ready?.notificationChannels?.[channel];
                  return (
                    <div key={channel} className="flex justify-between items-center gap-4">
                      <span className="text-sm text-foreground capitalize">{channel}</span>
                      <Badge
                        className={
                          on
                            ? 'bg-muted/60 text-foreground border border-border'
                            : 'bg-muted text-foreground border border-border'
                        }
                      >
                        {on == null ? 'unknown' : on ? 'configured' : 'not configured'}
                      </Badge>
                    </div>
                  );
                })}
                <p className="text-xs text-muted-foreground pt-2 border-t">
                  A channel that is off is not an error — it is a channel with no
                  credentials. Notifications still persist in-app either way.
                </p>
              </CardContent>
            </Card>
          </div>

          {/* ── Registered models ── */}
          <Card className="shadow-lg">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <Brain className="h-5 w-5 text-purple-600" />
                Registered models
              </CardTitle>
              <CardDescription>
                The registry decides what is served. A model is enabled only when a
                trained artifact exists and its measured balanced accuracy beats chance.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {modelCards ? (
                <div className="space-y-3">
                  {modelCards.models.map((model) => (
                    <div
                      key={model.scanType}
                      className="flex flex-wrap justify-between items-start gap-3 p-3 rounded-lg border"
                    >
                      <div>
                        <span className="font-semibold capitalize text-foreground">
                          {model.scanType}
                        </span>
                        {model.evaluation ? (
                          <p className="text-xs text-muted-foreground mt-1 tabular-nums">
                            balanced acc {(model.evaluation.balancedAccuracy * 100).toFixed(1)}% ·
                            sensitivity {(model.evaluation.sensitivity * 100).toFixed(1)}% ·
                            specificity {(model.evaluation.specificity * 100).toFixed(1)}%
                          </p>
                        ) : (
                          <p className="text-xs text-muted-foreground mt-1">
                            No evaluation recorded.
                          </p>
                        )}
                        {model.disabledReason && (
                          <p className="text-xs text-red-600 mt-1">{model.disabledReason}</p>
                        )}
                      </div>
                      <Badge
                        className={
                          model.enabled
                            ? 'bg-muted/60 text-foreground border border-border'
                            : 'bg-muted/60 text-red-600 dark:text-red-400 border border-border'
                        }
                      >
                        {model.enabled ? 'Serving' : 'Disabled'}
                      </Badge>
                    </div>
                  ))}
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">Loading the registry…</p>
              )}

              <p className="text-xs text-muted-foreground mt-4 pt-4 border-t">
                There is no Retrain or Update button here. Retraining is a scripted,
                reviewed operation that produces a new evaluation — it is not something
                to trigger from a dashboard, and the buttons that appeared to do it only
                showed a toast.
              </p>
            </CardContent>
          </Card>

          {/* ── What this screen cannot tell you ── */}
          <Card className="shadow-lg border-amber-300">
            <CardHeader>
              <CardTitle className="flex items-center gap-2">
                <AlertTriangle className="h-5 w-5 text-amber-600" />
                Not monitored from here
              </CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="space-y-2 text-sm text-muted-foreground">
                <li className="flex gap-2">
                  <span aria-hidden className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                  <span>
                    <span className="text-foreground font-medium">Backups.</span> This
                    deployment has no backup system. The panel that stood here reported
                    "2 hours ago — Success", which was a literal. Recovery points are a
                    deployment-side concern and nothing in the application can confirm one
                    exists.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span aria-hidden className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                  <span>
                    <span className="text-foreground font-medium">Uptime and logs.</span>{' '}
                    Nothing external polls /api/ready and no log drain is configured. Both
                    have to be added where the app is hosted.
                  </span>
                </li>
                <li className="flex gap-2">
                  <span aria-hidden className="mt-[7px] h-1.5 w-1.5 shrink-0 rounded-full bg-amber-500" />
                  <span>
                    <span className="text-foreground font-medium">Storage and replicas.</span>{' '}
                    Single instance, single database. There is no cluster and no CDN,
                    whatever the previous version of this card said.
                  </span>
                </li>
              </ul>
            </CardContent>
          </Card>
        </div>
      )}
    </div>
  );
}