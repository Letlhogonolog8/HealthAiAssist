import { useState, lazy, Suspense } from "react";
import { useQuery } from '@tanstack/react-query';
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { 
  Shield, 
  Brain, 
  Stethoscope, 
  User, 
  BarChart3, 
  FileText, 
  Upload, 
  Search,
  LogOut,
  Settings,
  Bell,
  Heart,
  Activity,
  TrendingUp,
  Users,
  Calendar,
  Clock,
  MessageSquare,
  Eye
} from "lucide-react";
import { PortalShell, type PortalNavGroup } from "./portal/portal-shell";
import { StatTile, Panel, EmptyState, formatStat } from "./portal/stat-tile";
import AIScanSimulator from "./ai-scan-simulator-fixed";
import SecuritySettingsDialog from "./security-settings-dialog";
import OfflineScanQueue from "./offline-scan-queue";
import ModelPerformancePanel from "./model-performance-panel";
const GoogleAIScanner = lazy(() => import("./google-ai-scanner"));
const PatientPortalFinal = lazy(() => import("./patient-portal-final"));
import AppointmentScheduler from "./appointment-scheduler";
import SimpleAppointmentBooking from "./simple-appointment-booking";

const PatientManagement = lazy(() => import("./patient-management"));
/**
 * Role dashboards are loaded when the tab that needs them is opened.
 *
 * This file eagerly imported all of them, so a patient's browser downloaded the
 * admin dashboard (96 kB of source), the radiologist review queue and the
 * doctor portal in order to render a patient portal it would never leave.
 */
const AdminDashboard = lazy(() => import("./admin-dashboard"));

const RadiologistDashboard = lazy(() => import("./radiologist-dashboard"));
const DoctorScheduleAppointment = lazy(() => import("./doctor-schedule-appointment"));
const DoctorPortal = lazy(() => import("./doctor-portal"));
import DoctorReports from "./doctor-reports";
import DoctorPatients from "./doctor-patients";
import { DoctorAppointmentSection } from "./doctor-appointment-section";
const CancerDetection = lazy(() => import("@/pages/cancer-detection"));
const EnhancedChatbot = lazy(() => import("./enhanced-chatbot"));
import CancerRiskQuestionnaire from "./cancer-risk-questionnaire";
const LungNoduleTool = lazy(() => import("./lung-nodule-tool"));
const MedicalImageViewer = lazy(() => import("./medical-image-viewer"));
const RealTimeSkinScanner = lazy(() => import("./real-time-skin-scanner"));
import ChatNotifications from "./chat-notifications";

interface DashboardLayoutProps {
  user: any;
  onLogout: () => void;
}

/** Seconds of process uptime, rendered for a human. */
function formatProcessUptime(seconds: number): string {
  if (seconds < 60) return `${seconds}s`;
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ${Math.floor((seconds % 3600) / 60)}m`;
  return `${Math.floor(seconds / 86400)}d ${Math.floor((seconds % 86400) / 3600)}h`;
}

/**
 * "3 days ago" from an instant, or empty when there is nothing to format.
 *
 * Tolerant of what the activity endpoints actually return: an ISO string, a
 * Date, or a value that does not parse at all. An unparseable timestamp renders
 * as nothing rather than as "Invalid Date".
 */
function formatRelative(value: unknown): string {
  if (!value) return '';
  const when = new Date(value as string);
  if (Number.isNaN(when.getTime())) return '';

  const seconds = Math.round((Date.now() - when.getTime()) / 1000);
  if (seconds < 60) return 'just now';

  const units: Array<[number, string]> = [
    [60, 'minute'],
    [3600, 'hour'],
    [86400, 'day'],
    [604800, 'week'],
  ];
  for (let i = units.length - 1; i >= 0; i--) {
    const [size, name] = units[i];
    if (seconds >= size) {
      const n = Math.floor(seconds / size);
      return `${n} ${name}${n === 1 ? '' : 's'} ago`;
    }
  }
  return when.toLocaleDateString();
}

export default function DashboardLayout({ user, onLogout }: DashboardLayoutProps) {
  const [activeTab, setActiveTab] = useState("overview");
  const [securityOpen, setSecurityOpen] = useState(false);


  // Fetch real-time stats based on user role
  const { data: statsData, isLoading: statsLoading, error: statsError } = useQuery({
    queryKey: [`/api/${user.role}/stats`],
    queryFn: async () => {
      const response = await fetch(`/api/${user.role}/stats`, {
        credentials: 'include'
      });
      if (!response.ok) {
        // Fail rather than substitute. This previously returned a block of
        // invented numbers whenever the API errored — including
        // `criticalCases: 1` and `pendingReports: 3`. A clinician cannot tell a
        // fabricated caseload from a real one, and "1 critical case" shown
        // during an outage is worse than no number at all.
        throw new Error(`Stats unavailable (${response.status})`);
      }
      return response.json();
    },
    retry: false,
    refetchOnWindowFocus: false
  });

  const {
    data: recentActivities,
    isLoading: activitiesLoading,
    isError: activitiesError,
  } = useQuery({
    queryKey: [`/api/${user.role}/activities/recent`],
    queryFn: async () => {
      const response = await fetch(`/api/${user.role}/activities/recent`, {
        credentials: 'include'
      });
      if (!response.ok) {
        /**
         * A failed request is an error, not an activity feed.
         *
         * Two fabricated entries were returned here whenever this call failed —
         * "System backup completed successfully, 2 hours ago" and "New scan
         * results available, 4 hours ago" — rendered in the same list as real
         * events, on every role's dashboard, indistinguishable from history that
         * actually happened. The second one is the worse of the two: it tells a
         * patient a result is waiting for them when the server could not be
         * reached at all.
         */
        throw new Error(`Recent activity could not be loaded (${response.status}).`);
      }
      return response.json();
    },
    retry: false,
    refetchOnWindowFocus: false
  });

  /**
   * Each role's sections, grouped by task. Removed earlier and not to come
   * back: the radiologist's "appointments" (no panel, no data: an appointment
   * has no radiologist), the doctor's "debug" (no panel), and the patient's
   * "blood-tests" (a browser-side risk score from hand-written weights that
   * named cancer types; never measured against anything).
   *
   * "Google AI" is now "Analyse a scan". It was named after a vendor; the tool
   * posts to /api/scans/analyze, which runs this project's own models.
   */
  const NAV: Record<string, PortalNavGroup[]> = {
    patient: [
      {
        items: [
          { id: 'overview', label: 'Home', icon: BarChart3,
            description: 'Your scans, results and appointments at a glance. Every result is reviewed by a clinician before it is final.' },
          { id: 'scan', label: 'Upload a scan', icon: Upload,
            description: 'Upload an image for a clinician to review. Where a validated model exists it gives a pre-analysis first; where none does, the scan goes straight to a clinician.' },
          { id: 'results', label: 'My results', icon: FileText,
            description: 'Your scans and what has been found, including the clinician’s review.' },
          { id: 'appointments', label: 'Appointments', icon: Calendar,
            description: 'Book, reschedule or cancel an appointment.' },
        ],
      },
      {
        label: 'Tools',
        items: [
          { id: 'questionnaire', label: 'Risk questionnaire', icon: Heart,
            description: 'Answer questions about history and lifestyle to share with your clinician.' },
          { id: 'skin-scanner', label: 'Skin camera check', icon: Eye,
            description: 'Check that a photo of a skin lesion is usable before you upload it.' },
        ],
      },
    ],
    doctor: [
      {
        items: [
          { id: 'overview', label: 'Home', icon: BarChart3,
            description: 'What needs your attention today.' },
          { id: 'patients', label: 'Patients', icon: Users,
            description: 'Patients in your care.' },
          { id: 'reports', label: 'Reports', icon: FileText,
            description: 'Scans waiting for your report, and reports you have signed.' },
          { id: 'appointments', label: 'Appointments', icon: Calendar,
            description: 'Your diary.' },
          { id: 'schedule', label: 'Book an appointment', icon: Clock,
            description: 'Book a patient from your panel into your diary.' },
        ],
      },
      {
        label: 'Analysis tools',
        items: [
          { id: 'google-ai', label: 'Analyse a scan', icon: Brain,
            description: 'Upload an image for a model pre-analysis. The result is decision support for your review, never a diagnosis.' },
          { id: 'lung-nodule', label: 'Lung nodule', icon: Activity,
            description: 'Mark a nodule on a CT slice (DICOM) for characterisation. Research and internal validation only.' },
        ],
      },
    ],
    radiologist: [
      {
        items: [
          { id: 'overview', label: 'Workstation', icon: BarChart3,
            description: 'Your reading queue at a glance.' },
          { id: 'scans', label: 'Reading queue', icon: FileText, badge: statsData?.pendingReviews ?? null,
            description: 'Scans waiting for review, most urgent first. Agree, disagree or override the model, then sign off.' },
          { id: 'completed', label: 'Completed', icon: Calendar,
            description: 'Scans you have reported.' },
          { id: 'outcomes', label: 'Outcomes', icon: TrendingUp,
            description: 'Record what was confirmed. This is what turns model outputs into measured performance.' },
        ],
      },
      {
        label: 'Analysis tools',
        items: [
          { id: 'google-ai', label: 'Analyse a scan', icon: Brain,
            description: 'Upload an image for a model pre-analysis. The result is decision support for your review, never a diagnosis.' },
          { id: 'lung-nodule', label: 'Lung nodule', icon: Activity,
            description: 'Mark a nodule on a CT slice (DICOM) for characterisation. Research and internal validation only.' },
        ],
      },
    ],
    admin: [
      {
        items: [
          { id: 'overview', label: 'Home', icon: BarChart3,
            description: 'System health, model status and recent activity.' },
          { id: 'analytics', label: 'Analytics', icon: TrendingUp,
            description: 'Usage and model performance, read from the database.' },
          { id: 'users', label: 'Users', icon: Users,
            description: 'Accounts, roles and MFA enrolment.' },
          { id: 'system', label: 'System', icon: Shield,
            description: 'Services, storage, encryption and the audit trail.' },
        ],
      },
    ],
  };
  const navGroups = NAV[user.role] ?? NAV.patient;
  const config = { tabs: navGroups.flatMap((g) => g.items.map((i) => i.id)) };

  /**
   * The patient's home. Only patients use it now: every clinical role's
   * overview is its own dashboard component.
   *
   * "Health Score" and "Health Insights" stay gone (see git history: one was a
   * substring search defaulting to "Good", the other never had data). The
   * old screen's tiles, quick-action buttons and activity feed each had their
   * own colour; colour now marks only what needs attention.
   */
  const renderOverview = () => {
    const tiles = [
      { label: 'Completed scans', key: 'completedScans', icon: Activity, to: 'results',
        hint: 'Reviewed by a clinician' },
      { label: 'Awaiting review', key: 'pendingResults', icon: Clock, to: 'results',
        hint: 'A clinician has not reviewed these yet' },
      { label: 'Flagged for review', key: 'flaggedForReview', icon: Heart, to: 'results',
        hint: 'Your clinician will discuss these with you' },
    ];

    return (
      <div className="space-y-6">
        {statsError && (
          <div role="alert" className="rounded-lg border border-amber-500/40 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
            Your figures could not be loaded just now. This is a connection problem, not an empty record.
          </div>
        )}

        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {tiles.map((t) => {
            const raw = statsData ? statsData[t.key] : undefined;
            return (
              <StatTile
                key={t.key}
                label={t.label}
                icon={t.icon}
                value={formatStat(raw)}
                hint={t.hint}
                loading={statsLoading}
                tone={t.key === 'flaggedForReview' && typeof raw === 'number' && raw > 0 ? 'attention' : 'neutral'}
                onClick={() => setActiveTab(t.to)}
              />
            );
          })}
        </div>

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-5">
          <Panel title="Recent activity" icon={Activity} className="lg:col-span-3">
            {activitiesLoading ? (
              <div className="space-y-2">
                {[1, 2, 3].map((i) => <div key={i} className="h-10 animate-pulse rounded-md bg-muted" />)}
              </div>
            ) : Array.isArray(recentActivities) && recentActivities.length > 0 ? (
              <ul className="divide-y divide-border">
                {recentActivities.map((item: any, idx: number) => {
                  /* The server sends an ISO instant; it is rendered relative,
                     and an unparseable one renders as nothing. */
                  const message = item.message || item.description || 'Activity';
                  const status = (item.status || item.type || '').toString().toLowerCase();
                  const dot = status.includes('critical') ? 'bg-red-500'
                    : status.includes('abnormal') ? 'bg-amber-500' : 'bg-muted-foreground/40';
                  return (
                    <li key={idx} className="flex items-center gap-3 py-2.5 first:pt-0 last:pb-0">
                      <span aria-hidden className={`h-2 w-2 shrink-0 rounded-full ${dot}`} />
                      <span className="flex-1 text-sm text-foreground">{message}</span>
                      <span className="whitespace-nowrap text-xs text-muted-foreground">
                        {formatRelative(item.timestamp || item.date || '')}
                      </span>
                    </li>
                  );
                })}
              </ul>
            ) : activitiesError ? (
              /* Distinct from an empty feed: this is about the request, not the account. */
              <p className="text-sm text-amber-700 dark:text-amber-300">
                Recent activity could not be loaded. This is a connection problem, not an empty history.
              </p>
            ) : (
              <EmptyState icon={Activity} title="Nothing yet">
                When you upload a scan or book an appointment, it will appear here.
              </EmptyState>
            )}
          </Panel>

          <Panel title="What would you like to do?" className="lg:col-span-2">
            <div className="flex flex-col gap-2.5">
              <Button className="justify-start" onClick={() => setActiveTab('scan')}>
                <Upload className="mr-2 h-4 w-4" /> Upload a scan
              </Button>
              <Button variant="outline" className="justify-start" onClick={() => setActiveTab('appointments')}>
                <Calendar className="mr-2 h-4 w-4" /> Book an appointment
              </Button>
              <Button variant="outline" className="justify-start" onClick={() => setActiveTab('results')}>
                <FileText className="mr-2 h-4 w-4" /> View my results
              </Button>
              <Button variant="outline" className="justify-start" onClick={() => { window.location.href = '/chat'; }}>
                <MessageSquare className="mr-2 h-4 w-4" /> Message my care team
              </Button>
            </div>
            <p className="mt-4 border-t border-border pt-4 text-xs leading-relaxed text-muted-foreground">
              HealthAI is a research prototype. A result here is never a diagnosis: a
              clinician reviews every scan, and your care team will contact you about
              anything that needs follow-up.
            </p>
          </Panel>
        </div>
      </div>
    );
  };

  return (
    <>
      <PortalShell
        user={user}
        groups={navGroups}
        active={activeTab}
        onSelect={setActiveTab}
        onSettings={() => setSecurityOpen(true)}
        onLogout={onLogout}
        headerActions={
          (user.role === 'doctor' || user.role === 'radiologist') ? (
            <ChatNotifications user={user} onChatOpen={() => window.location.href = '/chat'} />
          ) : null
        }
      >
        <Tabs value={activeTab} onValueChange={setActiveTab}>

            {/* A local boundary, so switching to a lazily-loaded tab shows a
                small placeholder in the content area rather than replacing the
                whole page with the route-level fallback. */}
            <Suspense
              fallback={
                <div className="flex items-center justify-center py-24">
                  <div className="w-10 h-10 bg-blue-600 rounded-full animate-pulse" />
                </div>
              }
            >

            <>
              <TabsContent value="overview">
                {user.role === 'admin' ? (
                  <AdminDashboard user={user} section={'overview'} hideLocalTabs setActiveTab={setActiveTab} />
                ) : user.role === 'doctor' ? (
                  <DoctorPortal user={user} setActiveTab={setActiveTab} />
                ) : user.role === 'radiologist' ? (
                  <RadiologistDashboard user={user} setActiveTab={setActiveTab} hideLocalTabs />
                ) : null}
              </TabsContent>

            </>

          {/* Patient-specific tabs */}
          {user.role === 'patient' && (
            <>
              {/*
                The patient's overview was four hardcoded cards and three
                invented events, shadowing renderOverview() — which reads
                /api/patient/stats and /api/patient/activities/recent and is
                what every other role gets.

                A brand-new account with an empty record was shown:

                  Health Score        85%
                  Total Scans         2
                  Next Appointment    Tomorrow 2PM
                  Last Scan           2 days ago

                  "Breast Cancer Scan completed - No abnormalities detected"
                  "Appointment scheduled with Dr. Smith"
                  "Lung CT Scan completed - Normal findings"

                Every one a literal. This is the patient's own screen, about
                their own health, and it told them they had been scanned twice,
                cleared once, and were due to be seen tomorrow — none of which
                had happened. "Breast Cancer Scan" names a modality with no
                classifier at all, and Dr. Smith is the same fictional clinician
                removed from the pending-reports endpoint.

                Health Score in particular was removed from /api/patient/stats
                for being derived from a substring search; it survived here as a
                flat 85%.
              */}
              <TabsContent value="overview">
                <div className="space-y-6">
                  {renderOverview()}
                </div>
              </TabsContent>
              
              {config.tabs.includes("scan") && (
                <TabsContent value="scan">
                  {/* Shown only when something is queued or the connection is
                      down. Placed above the uploader so a clinician sees what is
                      still waiting before capturing more. */}
                  <div className="mb-4">
                    <OfflineScanQueue />
                  </div>
                  <GoogleAIScanner />
                </TabsContent>
              )}

              {config.tabs.includes("results") && (
                <TabsContent value="results">
                  <PatientPortalFinal user={user} onNavigate={setActiveTab} />
                </TabsContent>
              )}

              {config.tabs.includes("appointments") && (
                <TabsContent value="appointments">
                  <AppointmentScheduler user={user} />
                </TabsContent>
              )}
            </>
          )}

            {/*
              Role-gated, because there is a second <TabsContent value="scans">
              below for radiologists and Radix renders every panel whose value
              matches -- not just the first.

              A radiologist opening Scans therefore got the upload-and-analyse
              tool stacked on top of a complete second copy of the
              RadiologistDashboard, the same component already filling the
              Overview tab: two sets of stat cards, two review queues, two
              Outcomes panels, each with its own queries in flight.
            */}
            {config.tabs.includes("scans") && user.role !== 'radiologist' && (
              <TabsContent value="scans">
                <div className="space-y-6">
                  <AIScanSimulator />
                </div>
              </TabsContent>
            )}

            {config.tabs.includes("cancer-detection") && (
              <TabsContent value="cancer-detection">
                <CancerDetection user={user} />
              </TabsContent>
            )}

            {config.tabs.includes("google-ai") && (
              <TabsContent value="google-ai">
                <GoogleAIScanner />
              </TabsContent>
            )}

            {config.tabs.includes("patients") && user.role === 'doctor' && (
              <TabsContent value="patients">
                <DoctorPatients 
                  user={user} 
                  onSectionChange={(section, data) => {
                    if (section === 'reports') {
                      setActiveTab('reports');
                    } else if (section === 'chat') {
                      // Navigate to chat with patient context
                      window.location.href = `/chat?patientId=${data?.patientId}&patientName=${encodeURIComponent(data?.patientName || '')}`;
                    } else if (section === 'appointments') {
                      setActiveTab('appointments');
                    }
                  }}
                />
              </TabsContent>
            )}

            {config.tabs.includes("patients") && user.role === 'admin' && (
              <TabsContent value="patients">
                <PatientManagement />
              </TabsContent>
            )}

            {/*
              A second analytics panel stood here and is removed.

              There were two <TabsContent value="analytics"> in this file: this
              hand-rolled one, gated on config.tabs, and the AdminDashboard
              section below, gated on the admin role. Only administrators have an
              "analytics" tab at all — so for the one role that can reach it,
              both matched and Radix rendered both. The tab showed the same three
              cards twice, once in a dark panel and once in a light one, with two
              different values labelled "Database Latency".

              AdminDashboard's version is the maintained one: it carries the
              model registry, the trend charts and the export. This one duplicated
              a subset of it.
            */}

            {/* Blood Test Analyzer */}
            {/* Cancer Risk Questionnaire */}
            {config.tabs.includes("questionnaire") && (
              <TabsContent value="questionnaire">
                <CancerRiskQuestionnaire 
                  user={user} 
                  onRequestTabChange={setActiveTab}
                />
              </TabsContent>
            )}

            {/* Lung nodule characterisation: a clinician marks a nodule on a
                CT slice. Clinician roles only; a patient never sees this tab. */}
            {config.tabs.includes("lung-nodule") && (
              <TabsContent value="lung-nodule">
                <LungNoduleTool />
              </TabsContent>
            )}

            {/* Real-time Skin Scanner */}
            {config.tabs.includes("skin-scanner") && (
              <TabsContent value="skin-scanner">
                <RealTimeSkinScanner />
              </TabsContent>
            )}

            {/* Reports Tab */}
            {config.tabs.includes("reports") && user.role === 'doctor' && (
              <TabsContent value="reports">
                <DoctorReports user={user} />
              </TabsContent>
            )}
            
            {/*
              This tab rendered AppointmentScheduler, the patient-facing booking
              wizard, under a header reading "Create and manage patient
              appointments". A clinician opening it was asked to "Select
              Professional Type — choose the type of medical professional you'd
              like to see", and shown a list headed "Your appointments" that
              queried /api/patient/appointments and so was empty for them however
              full their diary was.

              DoctorScheduleAppointment books for a patient on the clinician's own
              panel, through POST /api/doctor/appointments/schedule.
            */}
            {config.tabs.includes("schedule") && user.role === 'doctor' && (
              <TabsContent value="schedule">
                <DoctorScheduleAppointment user={user} />
              </TabsContent>
            )}

            {/*
              Scans opens on the review queue rather than repeating Overview.
              Both tabs mounted RadiologistDashboard with no argument, so they
              were the same screen twice and Scans landed the radiologist on the
              Workstation summary they had just left.
            */}
            {config.tabs.includes("scans") && user.role === 'radiologist' && (
              <TabsContent value="scans">
                <RadiologistDashboard
                  user={user}
                  setActiveTab={setActiveTab}
                  initialSection="pending"
                  hideLocalTabs
                />
              </TabsContent>
            )}

            {user.role === 'radiologist' && (
              <TabsContent value="completed">
                <RadiologistDashboard user={user} setActiveTab={setActiveTab} initialSection="completed" hideLocalTabs />
              </TabsContent>
            )}

            {user.role === 'radiologist' && (
              <TabsContent value="outcomes">
                <RadiologistDashboard user={user} setActiveTab={setActiveTab} initialSection="outcomes" hideLocalTabs />
              </TabsContent>
            )}

            {config.tabs.includes("appointments") && user.role === 'doctor' && (
              <TabsContent value="appointments">
                <div className="space-y-6">
                  <Card className="bg-card border-border">
                    <CardHeader>
                      <CardTitle className="text-foreground flex items-center gap-2">
                        <Calendar className="w-5 h-5" />
                        Appointment Management
                      </CardTitle>
                    </CardHeader>
                    <CardContent>
                      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
                        {/* Schedule New Appointment */}
                        <Card className="bg-muted border-border">
                          <CardHeader>
                            <CardTitle className="text-foreground text-lg">Schedule New Appointment</CardTitle>
                          </CardHeader>
                          <CardContent>
                            <p className="text-muted-foreground mb-4">Create appointments for your patients</p>
                            <Button 
                              className="w-full"
                              onClick={() => setActiveTab('schedule')}
                            >
                              <Calendar className="w-4 h-4 mr-2" />
                              Schedule Appointment
                            </Button>
                          </CardContent>
                        </Card>
                        
                        {/*
                          These four were 6 / 3 / 2 / 1 — literals, on a
                          clinician's own appointments tab. A doctor with an
                          empty diary was shown six appointments today, three of
                          them already completed.

                          They come from /api/doctor/stats now, which counts
                          them in the database and scopes them to the clinician
                          asking. A figure that has not loaded renders as a dash
                          rather than as zero: "0 appointments today" is a claim,
                          "—" is not.
                        */}
                        <Card className="bg-muted border-border">
                          <CardHeader>
                            <CardTitle className="text-foreground text-lg">Your appointments</CardTitle>
                          </CardHeader>
                          <CardContent>
                            <div className="space-y-3">
                              {[
                                { label: 'Today', key: 'todaysAppointments', tone: 'text-foreground' },
                                { label: 'Upcoming', key: 'upcomingAppointments', tone: 'text-blue-400' },
                                { label: 'Completed', key: 'appointmentsCompleted', tone: 'text-green-400' },
                                { label: 'Scans awaiting your report', key: 'pendingReports', tone: 'text-yellow-400' },
                              ].map((row) => {
                                const value = statsData ? statsData[row.key] : undefined;
                                return (
                                  <div key={row.key} className="flex justify-between">
                                    <span className="text-muted-foreground">{row.label}</span>
                                    <span className={`${row.tone} font-medium tabular-nums`}>
                                      {value ?? '—'}
                                    </span>
                                  </div>
                                );
                              })}
                            </div>
                          </CardContent>
                        </Card>
                      </div>
                    </CardContent>
                  </Card>
                  
                  {/* Appointment List */}
                  <div className="bg-card border border-border rounded-lg">
                    <DoctorAppointmentSection user={user} />
                  </div>
                </div>
              </TabsContent>
            )}
            
            {config.tabs.includes("appointments") && user.role === 'radiologist' && (
              <TabsContent value="appointments">
                <AppointmentScheduler user={user} />
              </TabsContent>
            )}

            {user.role === 'admin' && (
              <TabsContent value="analytics">
                <AdminDashboard user={user} section={'analytics'} hideLocalTabs setActiveTab={setActiveTab} />
              </TabsContent>
            )}

            {user.role === 'admin' && (
              <TabsContent value="users">
                <AdminDashboard user={user} section={'users'} hideLocalTabs setActiveTab={setActiveTab} />
              </TabsContent>
            )}

            {user.role === 'admin' && (
              <TabsContent value="system">
                <AdminDashboard user={user} section={'system'} hideLocalTabs setActiveTab={setActiveTab} />
              </TabsContent>
            )}

            </Suspense>
        </Tabs>
      </PortalShell>

      {/* Enhanced Chatbot */}
      <EnhancedChatbot 
        user={user}
        onActionClick={(action) => {
          // Each action names a section by task; which section that is depends
          // on the role. The targets were the patient's alone, so for a doctor
          // "view results" and "book a scan" opened sections that do not exist
          // for them (an empty page). An action with no section for this role
          // does nothing rather than land somewhere wrong.
          const TARGET: Record<string, Record<string, string>> = {
            schedule_appointment: { patient: 'appointments', doctor: 'schedule' },
            view_results: { patient: 'results', doctor: 'reports', radiologist: 'scans' },
            book_scan: { patient: 'scan', doctor: 'google-ai', radiologist: 'google-ai' },
          };
          const target = TARGET[action.type]?.[user.role];
          if (target && config.tabs.includes(target)) setActiveTab(target);
        }}
      />

      <SecuritySettingsDialog open={securityOpen} onOpenChange={setSecurityOpen} />
    </>
  );
}
