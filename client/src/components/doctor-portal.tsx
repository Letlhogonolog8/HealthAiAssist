import { useState, useEffect, useRef } from "react";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { StatTile, formatStat } from "./portal/stat-tile";
import { useToast } from "@/hooks/use-toast";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useWebSocketRealTime } from "@/hooks/useWebSocketRealTime";
import { ScanDetailsModal } from './ScanDetailsModal';
import { AnalysisResultsDisplay } from './AnalysisResultsDisplay';
import { 
  Users, 
  Calendar, 
  FileText, 
  AlertTriangle, 
  Clock, 
  CheckCircle, 
  XCircle,
  Edit,
  Trash2,
  Phone,
  MessageSquare,
  Activity,
  TrendingUp,
  Star,
  RefreshCw,
  Bell,
  User,
  Stethoscope,
  Heart,
  Brain
} from "lucide-react";

interface User {
  id: number;
  username: string;
  fullName: string;
  email: string;
  role: string;
}

interface Appointment {
  id: number;
  patientName: string;
  patientEmail: string;
  date: string;
  time: string;
  reason: string;
  status: 'pending' | 'confirmed' | 'completed' | 'cancelled';
  notes?: string;
  priority: 'low' | 'medium' | 'high';
}

/**
 * Matches what /api/doctor/patients returns.
 *
 * `condition`, `status` and `triageLevel` are gone. The server set them to the
 * literals 'Regular checkup', 'stable' and 'low' for every patient it returned,
 * and this file rendered the last two as badges — so a doctor was shown a green
 * STABLE / LOW RISK pair on every patient regardless of their scans.
 */
interface Patient {
  id: number;
  name: string;
  email: string;
  phone: string | null;
  age: number | null;
  gender: string | null;
  lastVisit: string | null;
  nextAppointment: string | null;
  scanCount: number;
  pendingScans: number;
  /** Highest risk band across this patient's scans. A scan finding, not a status. */
  highestScanRisk: string | null;
  highestScanRiskAt: string | null;
}

interface Report {
  id: number;
  patientName: string;
  scanType: string;
  date?: string;
  submittedAt: string;
  status: 'pending' | 'reviewed' | 'completed';
  priority: 'low' | 'medium' | 'high' | 'urgent';
  findings?: string;
  /** The clinician holding this scan, or null. Was the literal 'Dr. Smith'. */
  radiologist?: string | null;
  /** Null when the scan recorded no confidence. Was defaulted to '85%'. */
  aiConfidence?: string | null;
  triageLevel?: string | null;
  modelVersion?: string | null;
}

/**
 * Matches what /api/doctor/stats returns, scoped to this clinician.
 *
 * `avgConsultationTime` and `patientSatisfaction` are gone: there is no
 * consultation timer and no satisfaction survey behind either, and they were
 * served as the literals '18m' and 94.
 */
interface DoctorStats {
  activePatients: number;
  todaysAppointments: number;
  upcomingAppointments: number;
  appointmentsCompleted: number;
  pendingReports: number;
  criticalCases: number;
}

export default function DoctorPortal({ user, setActiveTab, onSectionChange }: { user: User; setActiveTab?: (tab: string) => void; onSectionChange?: (section: string, data?: any) => void }) {
  const [selectedAppointment, setSelectedAppointment] = useState<Appointment | null>(null);
  const [appointmentNotes, setAppointmentNotes] = useState("");
  const [chatMessage, setChatMessage] = useState("");
  const [activePatientId, setActivePatientId] = useState<number | null>(null);
  const [showScheduleDialog, setShowScheduleDialog] = useState(false);
  const [showNotifications, setShowNotifications] = useState(false);
  const notificationRef = useRef<HTMLDivElement>(null);

  // Close notifications when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (notificationRef.current && !notificationRef.current.contains(event.target as Node)) {
        setShowNotifications(false);
      }
    };

    if (showNotifications) {
      document.addEventListener('mousedown', handleClickOutside);
    }

    return () => {
      document.removeEventListener('mousedown', handleClickOutside);
    };
  }, [showNotifications]);
  const [scheduleForm, setScheduleForm] = useState({
    patientId: '',
    date: '',
    time: '',
    type: '',
    reason: ''
  });
  const [availableSlots, setAvailableSlots] = useState<string[]>([]);
  const [loadingSlots, setLoadingSlots] = useState(false);

  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Real-time WebSocket connection (disabled for now to prevent errors)
  const { isConnected, lastMessage, sendMessage } = {
    isConnected: false,
    lastMessage: null,
    sendMessage: () => false
  };

  // Fetch real-time stats with fallback
  const { data: stats, isLoading: statsLoading, error: statsError } = useQuery<DoctorStats>({
    queryKey: ['/api/doctor/stats'],
    queryFn: async () => {
      try {
        const response = await fetch('/api/doctor/stats', {
          credentials: 'include'
        });
        if (!response.ok) {
          throw new Error('Failed to fetch stats');
        }
        return response.json();
      } catch (error) {
        throw error;
      }
    },
    refetchInterval: 15000,
    retry: 1,
    staleTime: 30000
  });

  // Fetch appointments - using upcoming appointments to show scheduled ones
  const { data: appointments = [], refetch: refetchAppointments, error: appointmentsError } = useQuery<Appointment[]>({
    queryKey: ['/api/doctor/appointments/upcoming'],
    queryFn: async () => {
      const response = await fetch('/api/doctor/appointments/upcoming', {
        credentials: 'include'
      });
      /**
       * A failed request is an error, not an empty schedule.
       *
       * `return []` here made a 401, a 403 and a 500 all render as "no
       * appointments today" — a clinician cannot distinguish a clear diary from
       * a server they cannot reach, and the second one means they are about to
       * miss whatever is actually booked. The same pattern sat on the patient
       * list and the pending-report queue below.
       */
      if (!response.ok) {
        throw new Error(`Appointments could not be loaded (${response.status}).`);
      }
      return response.json();
    },
    refetchInterval: 5000,
    retry: 1
  });

  // Fetch active patients
  const { data: patients = [], isLoading: patientsLoading, error: patientsError } = useQuery<Patient[]>({
    queryKey: ['/api/doctor/patients'],
    queryFn: async () => {
      const response = await fetch('/api/doctor/patients', {
        credentials: 'include'
      });
      if (!response.ok) {
        throw new Error(`Your patient panel could not be loaded (${response.status}).`);
      }
      return response.json();
    },
    refetchInterval: 15000,
    retry: 1
  });

  // Fetch pending reports
  const { data: reports = [], error: reportsError } = useQuery<Report[]>({
    queryKey: ['/api/doctor/reports/pending'],
    queryFn: async () => {
      const response = await fetch('/api/doctor/reports/pending', {
        credentials: 'include'
      });
      if (!response.ok) {
        throw new Error(`Pending reports could not be loaded (${response.status}).`);
      }
      return response.json();
    },
    refetchInterval: 8000,
    retry: 1
  });

  // Fetch notifications
  const { data: notifications = [] } = useQuery({
    queryKey: ['/api/doctor/notifications'],
    queryFn: async () => {
      const response = await fetch('/api/doctor/notifications', {
        credentials: 'include'
      });
      if (!response.ok) {
        console.warn('Failed to fetch notifications, using fallback');
        return [];
      }
      return response.json();
    },
    refetchInterval: 10000,
    retry: 1
  });

  // Appointment action mutations
  const appointmentActionMutation = useMutation({
    mutationFn: async ({ appointmentId, action, notes }: { appointmentId: number; action: 'accept' | 'decline' | 'complete' | 'delete'; notes?: string }) => {
      let endpoint = `/api/doctor/appointments/${appointmentId}`;
      let method = 'POST';
      
      if (action === 'delete') {
        method = 'DELETE';
      } else {
        endpoint += `/${action}`;
      }
      
      const response = await fetch(endpoint, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: method !== 'DELETE' ? JSON.stringify({ notes }) : undefined,
      });
      
      if (!response.ok) {
        const errorData = await response.json().catch(() => ({ error: 'Unknown error' }));
        throw new Error(errorData.error || `Failed to ${action} appointment`);
      }
      return response.json();
    },
    onSuccess: (_, variables) => {
      toast({
        title: "Appointment Updated",
        description: `Appointment ${variables.action}ed successfully.`,
      });
      refetchAppointments();
      queryClient.invalidateQueries({ queryKey: ['/api/doctor/stats'] });
      setSelectedAppointment(null);
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to update appointment",
        variant: "destructive",
      });
    },
  });

  /**
   * Sends a message to a patient.
   *
   * This posted to /api/doctor/chat/send, which is not a route this server
   * registers, so every send 404'd and threw. There was no onError handler, so
   * react-query swallowed the rejection: the doctor saw no success toast and no
   * failure toast, the composer kept its text, and the message went nowhere —
   * a silent, unreported loss of a clinical message.
   *
   * The real endpoint is POST /api/chat/send, which persists the message
   * (encrypted at rest), enforces the role matrix, and pushes it over the
   * WebSocket. Credentials are included, because it requires a session.
   */
  const sendChatMutation = useMutation({
    mutationFn: async ({ patientId, message }: { patientId: number; message: string }) => {
      const response = await fetch('/api/chat/send', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ receiverId: patientId, message }),
      });
      if (!response.ok) {
        const detail = await response.json().catch(() => ({}));
        throw new Error(detail?.error ?? `Message could not be sent (${response.status}).`);
      }
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Message Sent",
        description: "Your message has been sent to the patient.",
      });
      setChatMessage("");
      queryClient.invalidateQueries({ queryKey: ['/api/chat/messages'] });
    },
    onError: (error: Error) => {
      // A clinical message that did not send has to say so.
      toast({
        title: "Message not sent",
        description: error.message,
        variant: "destructive",
      });
    },
  });

  // Schedule appointment mutation
  const scheduleAppointmentMutation = useMutation({
    mutationFn: async (appointmentData: any) => {
      const response = await fetch('/api/doctor/appointments/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(appointmentData),
      });
      if (!response.ok) throw new Error('Failed to schedule appointment');
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Appointment Scheduled",
        description: "The appointment has been scheduled successfully.",
      });
      refetchAppointments();
      queryClient.invalidateQueries({ queryKey: ['/api/doctor/stats'] });
      setShowScheduleDialog(false);
      setScheduleForm({ patientId: '', date: '', time: '', type: '', reason: '' });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to schedule appointment",
        variant: "destructive",
      });
    },
  });

  // Report approval mutation
  const approveReportMutation = useMutation({
    mutationFn: async ({ reportId, notes }: { reportId: number; notes?: string }) => {
      const response = await fetch(`/api/doctor/reports/${reportId}/approve`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ notes }),
      });
      if (!response.ok) throw new Error('Failed to approve report');
      return response.json();
    },
    onSuccess: () => {
      toast({
        title: "Report Approved",
        description: "The report has been approved successfully.",
      });
      queryClient.invalidateQueries({ queryKey: ['/api/doctor/reports/pending'] });
      queryClient.invalidateQueries({ queryKey: ['/api/doctor/stats'] });
    },
    onError: (error) => {
      toast({
        title: "Error",
        description: error.message || "Failed to approve report",
        variant: "destructive",
      });
    },
  });

  const handleAppointmentAction = (action: 'accept' | 'decline' | 'complete' | 'delete') => {
    if (selectedAppointment) {
      appointmentActionMutation.mutate({
        appointmentId: selectedAppointment.id,
        action,
        notes: appointmentNotes
      });
    }
  };

  const sendChatToPatient = (patientId: number) => {
    if (chatMessage.trim()) {
      sendChatMutation.mutate({ patientId, message: chatMessage });
    }
  };

  const fetchAvailableSlots = async (date: string) => {
    if (!date) return;
    
    setLoadingSlots(true);
    try {
      const response = await fetch(`/api/doctor/appointments/available-slots?date=${date}`);
      if (response.ok) {
        const slots = await response.json();
        setAvailableSlots(slots);
      } else {
        console.error('Failed to fetch available slots');
        setAvailableSlots([]);
      }
    } catch (error) {
      console.error('Error fetching available slots:', error);
      setAvailableSlots([]);
    } finally {
      setLoadingSlots(false);
    }
  };

  const handleScheduleAppointment = () => {
    if (!scheduleForm.patientId || !scheduleForm.date || !scheduleForm.time || !scheduleForm.type) {
      toast({
        title: "Error",
        description: "Please fill in all required fields",
        variant: "destructive",
      });
      return;
    }

    scheduleAppointmentMutation.mutate({
      patientId: scheduleForm.patientId,
      appointmentDate: scheduleForm.date,
      appointmentTime: scheduleForm.time,
      type: scheduleForm.type,
      reason: scheduleForm.reason || 'Doctor scheduled appointment'
    });
  };

  const getStatusColor = (status: string) => {
    switch (status) {
      case 'pending': return 'bg-yellow-600';
      case 'confirmed': return 'bg-blue-600';
      case 'completed': return 'bg-green-600';
      case 'cancelled': return 'bg-red-600';
      default: return 'bg-gray-600';
    }
  };

  const getPriorityColor = (priority: string) => {
    switch (priority) {
      case 'high': return 'text-red-500';
      case 'medium': return 'text-yellow-500';
      case 'low': return 'text-green-500';
      default: return 'text-muted-foreground';
    }
  };

  const getRiskColor = (risk: string) => {
    switch (risk) {
      case 'high': return 'bg-muted/60 text-red-800 border-border';
      case 'medium': return 'bg-muted/60 text-foreground border-border';
      case 'low': return 'bg-muted/60 text-foreground border-border';
      default: return 'bg-muted text-foreground border-border';
    }
  };

  // getPatientStatusColor() stood here and is removed with its last caller. It
  // coloured a patient 'stable' green, 'follow-up' yellow and 'critical' red —
  // from a field the server set to the literal 'stable' for everyone.

  /*
   * The portal shell already says whose portal this is. This component drew a
   * second header beneath it — "Doctor Portal / Welcome back, Dr. Dr …", the
   * prefix doubled for anyone whose name already carried it — and a "Connected
   * / Offline" pill wired to a hard-coded `isConnected: false`, so every doctor
   * was told the system was offline while it was working.
   */
  const tiles: Array<{ label: string; value: unknown; icon: any; hint?: string; tone?: 'attention' | 'critical'; to?: string }> = [
    { label: 'Patients in your care', value: stats?.activePatients, icon: Users, to: 'patients' },
    { label: "Today's appointments", value: stats?.todaysAppointments, icon: Calendar, to: 'appointments',
      hint: stats?.upcomingAppointments != null ? `${stats.upcomingAppointments} upcoming` : undefined },
    { label: 'Reports to write', value: stats?.pendingReports, icon: FileText, to: 'reports',
      tone: (stats?.pendingReports ?? 0) > 0 ? 'attention' : undefined },
    { label: 'Critical cases', value: stats?.criticalCases, icon: AlertTriangle, to: 'reports',
      tone: (stats?.criticalCases ?? 0) > 0 ? 'critical' : undefined,
      hint: (stats?.criticalCases ?? 0) > 0 ? 'Need your attention' : undefined },
  ];

  return (
    <div className="space-y-6">

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        {statsError ? (
          <div className="col-span-full rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
            Your counters could not be loaded. Some features may be limited.
          </div>
        ) : (
          tiles.map((t) => (
            <StatTile
              key={t.label}
              label={t.label}
              icon={t.icon}
              value={formatStat(t.value)}
              hint={t.hint}
              tone={t.tone}
              loading={statsLoading}
              onClick={t.to ? () => setActiveTab?.(t.to!) : undefined}
            />
          ))
        )}
      </div>

        {/*
          Says which lists failed, and says plainly that a failed list is not an
          empty one.

          The banner this replaces read "Dashboard is running in offline mode.
          Some data may not be current", appeared only for the stats query, and
          sat below panels that were simultaneously rendering "no appointments"
          and "no patients" because each of those queries swallowed its own error
          and returned []. A clinician had no way to tell an empty diary from an
          unreachable server.
        */}
        {(statsError || appointmentsError || patientsError || reportsError) && (
          <div className="mb-6">
            <div className="bg-red-50 dark:bg-red-900/20 border border-red-200 dark:border-red-800 rounded-lg p-3">
              <div className="flex items-start">
                <AlertTriangle className="w-4 h-4 text-red-500 mr-2 mt-0.5 flex-shrink-0" />
                <div className="text-sm text-red-700 dark:text-red-300">
                  <p className="font-medium">Some of this dashboard could not be loaded.</p>
                  <ul className="list-disc ml-4 mt-1 space-y-0.5">
                    {statsError && <li>Your counters</li>}
                    {appointmentsError && <li>Your appointments</li>}
                    {patientsError && <li>Your patient panel</li>}
                    {reportsError && <li>Pending reports</li>}
                  </ul>
                  <p className="mt-2">
                    Where a section is listed above, an empty panel means the data
                    could not be read — not that there is nothing there. Reload, or
                    sign in again, before relying on this screen.
                  </p>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Overview Content */}
        <div className="mt-6 space-y-6">
            <div className="flex flex-wrap gap-2.5">
              <Button onClick={() => setActiveTab?.('reports')}>
                <FileText className="mr-2 h-4 w-4" /> Write reports
              </Button>
              <Button variant="outline" onClick={() => { setActiveTab?.('patients'); onSectionChange?.('patients'); }}>
                <Users className="mr-2 h-4 w-4" /> My patients
              </Button>
              <Button variant="outline" onClick={() => setShowScheduleDialog(true)}>
                <Calendar className="mr-2 h-4 w-4" /> Book an appointment
              </Button>
              <Button variant="outline" onClick={() => setActiveTab?.('google-ai')}>
                <Brain className="mr-2 h-4 w-4" /> Analyse a scan
              </Button>
        <div className="relative ml-auto" ref={notificationRef}>
                <Button 
                  variant="ghost" 
                  className="relative"
                  onClick={() => setShowNotifications(!showNotifications)}
                  aria-expanded={showNotifications}
                >
                  <Bell className="w-4 h-4 mr-2" /> Notifications
                  {(notifications as any[])?.length > 0 && (
                    <div className="absolute -top-1 -right-1 w-4 h-4 bg-red-500 rounded-full flex items-center justify-center">
                      <span className="text-xs text-white">{(notifications as any[]).length}</span>
                    </div>
                  )}
                </Button>
                {showNotifications && (
                  <div className="absolute right-0 top-full mt-2 w-80 bg-card border border-border rounded-lg shadow-lg z-50">
                    <div className="p-3 border-b border-border">
                      <h3 className="font-medium text-foreground">Notifications</h3>
                    </div>
                    <div className="max-h-64 overflow-y-auto">
                      {(notifications as any[])?.length > 0 ? (
                        (notifications as any[]).map((notification: any, index: number) => (
                          <div 
                            key={index} 
                            className="p-3 border-b border-border hover:bg-muted cursor-pointer transition-colors"
                            onClick={() => {
                              if (notification.type === 'scan_result') {
                                // 'scans' is not a doctor's section; results to report are under Reports.
                                setActiveTab?.('reports');
                              } else if (notification.type === 'appointment') {
                                setActiveTab?.('appointments');
                              }
                              setShowNotifications(false);
                            }}
                          >
                            <p className="text-sm text-foreground">{notification.message}</p>
                            <p className="text-xs text-muted-foreground mt-1">{notification.timestamp}</p>
                          </div>
                        ))
                      ) : (
                        <div className="p-4 text-center text-muted-foreground">
                          <Bell className="w-8 h-8 mx-auto mb-2 opacity-50" />
                          <p className="text-sm">No new notifications</p>
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            </div>

            <div className="grid grid-cols-1 xl:grid-cols-2 gap-6">
              {/* Today's Appointments */}
              <Card className="bg-card border-border shadow-sm">
                <CardHeader className="pb-4">
                  <div className="flex items-center justify-between">
                    <CardTitle className="flex items-center text-foreground">
                      <Calendar className="w-5 h-5 mr-2 text-blue-400" />
                      Upcoming appointments
                    </CardTitle>
                  </div>
                </CardHeader>
                <CardContent className="pt-0">
                  {appointments.length === 0 ? (
                    <div className="text-center py-12">
                      <Calendar className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                      <p className="text-muted-foreground">No upcoming appointments</p>
                    </div>
                  ) : (
                    <div className="space-y-3">
                      {appointments.map((appointment) => (
                        <div key={appointment.id} className="p-4 bg-muted rounded-lg border border-border">
                          <div className="flex justify-between items-start">
                            <div className="flex-1">
                              <p className="font-medium text-foreground">{appointment.patientName}</p>
                              <p className="text-sm text-muted-foreground mt-1">{appointment.reason}</p>
                              <p className="text-sm text-muted-foreground mt-1">{appointment.time}</p>
                            </div>
                            <div className="flex items-center space-x-2">
                              <AlertTriangle className={`w-4 h-4 ${getPriorityColor(appointment.priority)}`} />
                              <Badge className={getStatusColor(appointment.status)}>
                                {appointment.status}
                              </Badge>
                            </div>
                          </div>
                          
                          <div className="flex space-x-2 mt-3">
                            <Button 
                              size="sm" 
                              variant="outline"
                              onClick={() => setSelectedAppointment(appointment)}
                            >
                              <Edit className="w-3 h-3 mr-1" />
                              Manage
                            </Button>
                            <Button 
                              size="sm" 
                              variant="outline"
                              onClick={() => {
                                setActivePatientId(appointment.id);
                                // Open chat functionality
                              }}
                            >
                              <MessageSquare className="w-3 h-3 mr-1" />
                              Chat
                            </Button>

                          </div>
                        </div>
                      ))}
                    </div>
                  )}
                </CardContent>
              </Card>

              {/* Recent Patient Scans */}
              <Card className="bg-card border-border shadow-sm">
                <CardHeader>
                  <CardTitle className="flex items-center text-foreground">
                    <Activity className="w-5 h-5 mr-2 text-blue-400" />
                    Recent Patient Scans
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="text-center py-12">
                    <Activity className="w-12 h-12 text-muted-foreground mx-auto mb-4" />
                    <p className="text-muted-foreground">No recent scans available</p>
                  </div>
                </CardContent>
              </Card>
            </div>
            
            {/* Pending Reports Section */}
            {reports.length > 0 && (
              <Card className="bg-card border-border shadow-sm mt-6">
                <CardHeader>
                  <CardTitle className="flex items-center justify-between text-foreground">
                    <div className="flex items-center">
                      <FileText className="w-5 h-5 mr-2 text-blue-400" />
                      Pending Reports for Review
                    </div>
                    <Badge variant="outline" className="text-yellow-400 border-yellow-400">
                      {reports.length} pending
                    </Badge>
                  </CardTitle>
                </CardHeader>
                <CardContent>
                  <div className="space-y-2">
                    {reports.slice(0, 3).map((report) => (
                      <div key={report.id} className="p-3 bg-muted rounded-lg border border-border">
                        <div className="flex justify-between items-center">
                          <div className="flex-1">
                            <p className="font-medium text-foreground text-sm">{report.patientName}</p>
                            <p className="text-xs text-muted-foreground">{report.scanType} • {new Date(report.submittedAt).toLocaleDateString()}</p>
                          </div>
                          <div className="flex items-center gap-2">
                            <Badge className={`text-xs px-2 py-1 ${
                              report.priority === 'urgent' ? 'bg-red-100 text-red-800' :
                              report.priority === 'high' ? 'bg-yellow-100 text-yellow-800' :
                              'bg-blue-100 text-blue-800'
                            }`}>
                              {report.priority?.toUpperCase()}
                            </Badge>
                            <Button 
                              size="sm" 
                              onClick={() => approveReportMutation.mutate({ reportId: report.id })}
                              disabled={approveReportMutation.isPending}
                              className="text-xs px-2 py-1 h-6"
                            >
                              <CheckCircle className="w-3 h-3 mr-1" />
                              Approve
                            </Button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                  
                  {reports.length > 3 && (
                    <div className="mt-4 pt-3 border-t border-border">
                      <Button 
                        variant="outline" 
                        size="sm" 
                        className="w-full text-muted-foreground border-border hover:bg-muted"
                        onClick={() => setActiveTab?.('reports')}
                      >
                        View All {reports.length} Reports
                      </Button>
                    </div>
                  )}
                </CardContent>
              </Card>
            )}
        </div>

        {/* Patient Management Section */}
        {patients.length > 0 && (
          <Card className="bg-card border-border shadow-sm mt-6">
            <CardHeader>
              <CardTitle className="flex items-center text-foreground">
                <Users className="w-5 h-5 mr-2 text-blue-400" />
                Active Patients Overview
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {patients.slice(0, 6).map((patient) => (
                  <div key={patient.id} className="p-4 bg-muted rounded-lg border border-border">
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <p className="font-medium text-foreground">{patient.name}</p>
                        <p className="text-sm text-muted-foreground">
                          {patient.age === null ? 'Age not recorded' : `${patient.age} years`}
                          {', '}
                          {patient.gender ?? 'gender not recorded'}
                        </p>
                      </div>
                      {/*
                        A scan finding, labelled as one. This badge showed
                        patient.triageLevel, which the server set to 'low' for every
                        patient, so it read LOW on all of them.
                      */}
                      {patient.highestScanRisk ? (
                        <Badge className={getRiskColor(patient.highestScanRisk)}>
                          {patient.highestScanRisk.toUpperCase()} SCAN
                        </Badge>
                      ) : (
                        <Badge className="bg-muted text-foreground">NO SCAN FINDING</Badge>
                      )}
                    </div>
                    <div className="text-xs text-muted-foreground space-y-1">
                      <p>
                        Last appointment with you:{' '}
                        {patient.lastVisit
                          ? new Date(patient.lastVisit).toLocaleDateString()
                          : 'none recorded'}
                      </p>
                      <p>
                        Scans on file: {patient.scanCount}
                        {patient.pendingScans > 0 && ` (${patient.pendingScans} awaiting a read)`}
                      </p>
                    </div>
                    <div className="flex gap-2 mt-3">
                      <Button size="sm" variant="outline" className="text-xs">
                        <User className="w-3 h-3 mr-1" />
                        View Profile
                      </Button>
                      <Button 
                        size="sm" 
                        variant="outline" 
                        className="text-xs"
                        onClick={() => {
                          setActivePatientId(patient.id);
                          // Open chat functionality
                        }}
                      >
                        <MessageSquare className="w-3 h-3 mr-1" />
                        Message
                      </Button>
                    </div>
                  </div>
                ))}
              </div>
            </CardContent>
          </Card>
        )}

        {/* Schedule Appointment Dialog - Enhanced Professional Styling */}
        <Dialog open={showScheduleDialog} onOpenChange={setShowScheduleDialog}>
          <DialogContent aria-describedby={undefined} className="max-w-lg" data-enhanced="v2">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-3 text-xl">
                <div className="w-8 h-8 bg-white bg-opacity-20 rounded-full flex items-center justify-center">
                  <Calendar className="w-5 h-5" />
                </div>
                Schedule New Appointment - Enhanced
              </DialogTitle>
            </DialogHeader>
            
            <div className="space-y-6 p-2">
              <div className="space-y-2">
                <Label htmlFor="patient" className="font-semibold text-foreground flex items-center gap-2">
                  <User className="w-4 h-4" />
                  Select Patient
                </Label>
                <Select value={scheduleForm.patientId} onValueChange={(value) => setScheduleForm({...scheduleForm, patientId: value})}>
                  <SelectTrigger className="border-2 border-border focus:border-blue-500 bg-muted/60 focus:bg-card">
                    <SelectValue placeholder="Choose a patient" />
                  </SelectTrigger>
                  <SelectContent>
                    {patients.map((patient) => (
                      <SelectItem key={patient.id} value={patient.id.toString()}>
                        <div className="flex items-center gap-2">
                          <User className="w-4 h-4" />
                          {patient.name}
                        </div>
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              
              <div className="grid grid-cols-2 gap-4">
                <div className="space-y-2">
                  <Label htmlFor="date" className="font-semibold text-foreground flex items-center gap-2">
                    <Calendar className="w-4 h-4" />
                    Appointment Date
                  </Label>
                  <Input
                    id="date"
                    type="date"
                    value={scheduleForm.date}
                    onChange={(e) => {
                      const newDate = e.target.value;
                      setScheduleForm({...scheduleForm, date: newDate, time: ''});
                      if (newDate) {
                        fetchAvailableSlots(newDate);
                      }
                    }}
                    min={new Date().toISOString().split('T')[0]}
                    className="border-2 border-border focus:border-blue-500 bg-muted/60 focus:bg-card"
                  />
                </div>
                <div className="space-y-2">
                  <Label htmlFor="time" className="font-semibold text-foreground flex items-center gap-2">
                    <Clock className="w-4 h-4" />
                    Available Times
                  </Label>
                  <Select 
                    value={scheduleForm.time} 
                    onValueChange={(value) => setScheduleForm({...scheduleForm, time: value})}
                    disabled={!scheduleForm.date || loadingSlots}
                  >
                    <SelectTrigger className="border-2 border-blue-200 focus:border-blue-400">
                      <SelectValue placeholder={loadingSlots ? "Loading..." : "Select time"} />
                    </SelectTrigger>
                    <SelectContent>
                      {availableSlots.length === 0 && scheduleForm.date && !loadingSlots ? (
                        <SelectItem value="" disabled>No available slots</SelectItem>
                      ) : (
                        availableSlots.map((slot) => (
                          <SelectItem key={slot} value={slot}>
                            <div className="flex items-center gap-2">
                              <Clock className="w-4 h-4" />
                              {slot}
                            </div>
                          </SelectItem>
                        ))
                      )}
                    </SelectContent>
                  </Select>
                  {scheduleForm.date && availableSlots.length === 0 && !loadingSlots && (
                    <p className="text-sm text-amber-600 font-medium flex items-center gap-1">
                      <AlertTriangle className="w-4 h-4" />
                      No available slots for this date
                    </p>
                  )}
                </div>
              </div>
              
              <div className="space-y-2">
                <Label htmlFor="type" className="font-semibold text-foreground flex items-center gap-2">
                  <Stethoscope className="w-4 h-4" />
                  Appointment Type
                </Label>
                <Select value={scheduleForm.type} onValueChange={(value) => setScheduleForm({...scheduleForm, type: value})}>
                  <SelectTrigger className="border-2 border-blue-200 focus:border-blue-400">
                    <SelectValue placeholder="Choose consultation type" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="General Consultation">🩺 General Consultation</SelectItem>
                    <SelectItem value="Follow-up Appointment">📋 Follow-up Visit</SelectItem>
                    <SelectItem value="Cancer Screening">🔬 Cancer Screening</SelectItem>
                    <SelectItem value="Emergency Consultation">🚨 Emergency Care</SelectItem>
                    <SelectItem value="Diagnostic Imaging">📸 Diagnostic Imaging</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              
              <div className="space-y-2">
                <Label htmlFor="reason" className="font-semibold text-foreground flex items-center gap-2">
                  <FileText className="w-4 h-4" />
                  Reason for Visit
                </Label>
                <Textarea
                  id="reason"
                  value={scheduleForm.reason}
                  onChange={(e) => setScheduleForm({...scheduleForm, reason: e.target.value})}
                  placeholder="Describe the reason for this appointment..."
                  rows={3}
                  className="border-2 border-blue-200 focus:border-blue-400 resize-none"
                />
              </div>
              
              <div className="flex gap-3 pt-4">
                <Button 
                  onClick={handleScheduleAppointment}
                  disabled={scheduleAppointmentMutation.isPending || !scheduleForm.patientId || !scheduleForm.date || !scheduleForm.time || !scheduleForm.type}
                  className="flex-1"
                >
                  {scheduleAppointmentMutation.isPending ? (
                    <>
                      <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-white mr-2"></div>
                      Scheduling...
                    </>
                  ) : (
                    <>
                      <CheckCircle className="w-4 h-4 mr-2" />
                      Schedule Appointment
                    </>
                  )}
                </Button>
                <Button 
                  variant="outline" 
                  onClick={() => setShowScheduleDialog(false)}
                  disabled={scheduleAppointmentMutation.isPending}
                  className="flex-1 border border-border hover:border-gray-400"
                >
                  <XCircle className="w-4 h-4 mr-2" />
                  Cancel
                </Button>
              </div>
            </div>
          </DialogContent>
        </Dialog>

        {/* Appointment Management Dialog */}
        {selectedAppointment && (
          <Dialog open={!!selectedAppointment} onOpenChange={() => setSelectedAppointment(null)}>
            <DialogContent aria-describedby={undefined} className="bg-card border-border">
              <DialogHeader>
                <DialogTitle className="text-foreground">Manage Appointment</DialogTitle>
              </DialogHeader>
              
              <div className="space-y-4">
                <div className="grid grid-cols-2 gap-4">
                  <div>
                    <Label className="text-muted-foreground">Patient</Label>
                    <p className="text-foreground">{selectedAppointment.patientName}</p>
                  </div>
                  <div>
                    <Label className="text-muted-foreground">Time</Label>
                    <p className="text-foreground">{selectedAppointment.time}</p>
                  </div>
                </div>
                
                <div>
                  <Label className="text-muted-foreground">Reason</Label>
                  <p className="text-foreground">{selectedAppointment.reason}</p>
                </div>
                
                <div>
                  <Label htmlFor="notes" className="text-muted-foreground">Notes</Label>
                  <Textarea
                    id="notes"
                    value={appointmentNotes}
                    onChange={(e) => setAppointmentNotes(e.target.value)}
                    placeholder="Add notes about this appointment..."
                    className="bg-muted border-border text-foreground"
                  />
                </div>
                
                <div className="flex space-x-2">
                  <Button 
                    onClick={() => handleAppointmentAction('accept')}
                    disabled={appointmentActionMutation.isPending}
                    className=""
                  >
                    <CheckCircle className="w-4 h-4 mr-2" />
                    Accept
                  </Button>
                  <Button 
                    onClick={() => handleAppointmentAction('decline')}
                    disabled={appointmentActionMutation.isPending}
                    variant="outline"
                  >
                    <XCircle className="w-4 h-4 mr-2" />
                    Decline
                  </Button>
                  <Button 
                    onClick={() => handleAppointmentAction('complete')}
                    disabled={appointmentActionMutation.isPending}
                    className=""
                  >
                    <CheckCircle className="w-4 h-4 mr-2" />
                    Complete
                  </Button>
                  <Button 
                    onClick={() => handleAppointmentAction('delete')}
                    disabled={appointmentActionMutation.isPending}
                    variant="destructive"
                  >
                    <Trash2 className="w-4 h-4 mr-2" />
                    Delete
                  </Button>
                </div>
              </div>
            </DialogContent>
          </Dialog>
        )}
    </div>
  );
}