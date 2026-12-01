import { useEffect, useState } from "react";
import { StatTile, formatStat } from "./portal/stat-tile";
import OutcomeReviewPanel from "./outcome-review-panel";
import ScanExplanation from "./scan-explanation";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { Progress } from "@/components/ui/progress";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import {
  Brain, FileText, Calendar, Clock, Eye, CheckCircle, AlertCircle,
  TrendingUp, Scan, Activity, Star, Timer, Image, RefreshCw, AlertTriangle
} from "lucide-react";

/**
 * Matches what /api/radiologist/stats returns.
 *
 * `accuracyRate` is gone. The server returned the literal 96, and this file
 * rendered it four times — as "96% accuracy" under the review-time tile, as a
 * "Detection Confidence" progress bar filled to 96, and as an "Accuracy Rate"
 * row in Performance Metrics. Nothing measured it. Accuracy needs confirmed
 * outcomes, which live in `scan_outcomes` and are reported by
 * /api/models/performance with a denominator and a confidence interval; a
 * screening dashboard printing a bare 96% is exactly the claim this platform
 * exists to avoid making.
 *
 * `avgReviewTime` (the literal 3.2) and `workloadHours` (todayScans * 0.2) are
 * replaced by a measured median and the count it was computed from.
 */
interface RadiologyStats {
  pendingReviews: number;
  completedToday: number;
  totalScansReviewed: number;
  criticalCases: number;
  /** Mean of the model's self-reported confidence. Null when nothing recorded one. */
  meanAiConfidencePct: number | null;
  /** Median hours from arrival to sign-off over 30 days. Null until measurable. */
  medianReviewHours: number | null;
  reviewsMeasured: number;
  accuracy?: { available: boolean; reason: string; endpoint: string };
}

interface ScanReview {
  id: number;
  patientName: string;
  scanType: string;
  priority: 'urgent' | 'high' | 'medium' | 'low';
  submittedAt: string;
  /** Clinical risk as recorded by the analysis. Null when none was written. */
  triageLevel: string | null;
  aiPrediction: string;
  /**
   * The model's self-reported confidence, or null when nothing scored the scan.
   *
   * Was typed `number`, so every render site wrote `{scan.aiConfidence}%`
   * unguarded. The server sends null for a scan no model has run on, which
   * printed as "Confidence: %".
   */
  aiConfidence: number | null;
  /**
   * Always null: a scan has no referring-doctor column. Typed `string` here, so
   * the JSX rendered `Dr. {scan.referringDoctor}` and every row in the queue
   * displayed a bare "Dr." with nothing after it.
   */
  referringDoctor: string | null;
  /** Whether GET /api/scans/:id/image has anything to serve. */
  hasImage?: boolean;
  awaitingManualReview?: boolean;
  notes?: string;
  /** Which model produced the pre-analysis; null where none ran. */
  modelVersion?: string | null;
  /** True when a model made a call the reviewer must agree or disagree with. */
  modelRan?: boolean;
}

interface CompletedScan {
  id: number;
  patientName: string | null;
  scanType: string;
  completedAt: string;
  findings: string | null;
  recommendation: string | null;
  /**
   * Named for what it is.
   *
   * This was `aiAccuracy`, and the server field was renamed to aiConfidencePct
   * precisely because it holds the model's confidence rather than a measured
   * accuracy. The client was never updated, so it read a property that no
   * longer arrives and rendered "AI Accuracy: %" on every completed row --
   * mislabelled and blank at the same time.
   */
  aiConfidencePct: number | null;
  modelVersion?: string | null;
  aiAgreement?: 'agree' | 'disagree' | 'no_ai_result' | null;
  aiDisagreementReason?: string | null;
  triageLevel?: string | null;
  clinicianTriageLevel?: string | null;
}

/** A model card, as /api/models/cards returns it: the registry's own words. */
interface ModelCardLite {
  scanType: string;
  enabled: boolean;
  status?: 'CURRENT' | 'VALIDATION' | 'DISABLED';
  evaluation?: { sensitivity: number; specificity: number; dataset: string } | null;
}

/** "3 h", "2 d": how long a scan has waited. Blank for an unparseable date. */
function waitingFor(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return '';
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} d`;
}

const PRIORITY_RANK: Record<string, number> = { urgent: 3, high: 2, medium: 1, low: 0 };
const PRIORITY_LABEL: Record<string, string> = {
  urgent: 'Urgent review', high: 'Priority review', medium: 'Indeterminate', low: 'Routine',
};
/** Colour carries urgency, never diagnosis. */
const PRIORITY_CLASS: Record<string, string> = {
  urgent: 'bg-rose-600 text-white border-rose-600',
  high: 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-200 dark:border-rose-800/60',
  medium: 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-200 dark:border-amber-800/60',
  low: 'bg-muted text-muted-foreground border-border',
};

export default function RadiologistDashboard({
  user,
  setActiveTab,
  initialSection = 'overview',
  hideLocalTabs = false,
}: {
  user: any;
  setActiveTab?: (tab: string) => void;
  /** Which inner tab to open on. The Scans tab opens on the review queue. */
  initialSection?: 'overview' | 'pending' | 'completed' | 'outcomes';
  /**
   * The portal sidebar owns navigation. The sections used to be a second tab
   * row nested under the portal's own tabs, and the four stat tiles repeated
   * above every one of them.
   */
  hideLocalTabs?: boolean;
}) {
  const [activeSection, setActiveSection] = useState<string>(initialSection);
  useEffect(() => setActiveSection(initialSection), [initialSection]);
  const SECTION_TAB: Record<string, string> = { overview: 'overview', pending: 'scans', completed: 'completed', outcomes: 'outcomes' };
  const goToSection = (section: string) =>
    hideLocalTabs && setActiveTab ? setActiveTab(SECTION_TAB[section] ?? 'overview') : setActiveSection(section);
  const [searchText, setSearchText] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | 'urgent' | 'high' | 'medium' | 'low'>('all');
  const [sortBy, setSortBy] = useState<'submittedAt' | 'priority' | 'aiConfidence'>('priority');
  const [selectedScan, setSelectedScan] = useState<ScanReview | null>(null);
  const [reportText, setReportText] = useState('');
  const [findings, setFindings] = useState('');
  /** The radiologist's own call, recorded as a specialist_review outcome with the report. */
  const [reportOutcome, setReportOutcome] = useState<'malignant' | 'benign' | 'indeterminate' | ''>('');
  /** The reviewer's assessment of the model's pre-analysis. Required when a model ran. */
  const [aiAgreement, setAiAgreement] = useState<'agree' | 'disagree' | ''>('');
  const [disagreementReason, setDisagreementReason] = useState('');
  /** The reviewer's own priority, when it differs from the model's. */
  const [triageOverride, setTriageOverride] = useState<'' | 'low' | 'medium' | 'high'>('');
  const resetReview = () => {
    setSelectedScan(null);
    setReportText('');
    setFindings('');
    setReportOutcome('');
    setAiAgreement('');
    setDisagreementReason('');
    setTriageOverride('');
  };
  const [showStatsModal, setShowStatsModal] = useState(false);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  // Handle refresh functions
  const handleRefreshPending = () => {
    queryClient.invalidateQueries({ queryKey: ['/api/radiologist/pending-reviews'] });
  };

  const handleRefreshCompleted = () => {
    queryClient.invalidateQueries({ queryKey: ['/api/radiologist/completed-today'] });
  };

  // Enhanced radiologist statistics query with error handling
  const { 
    data: radiologyStats, 
    isLoading: statsLoading, 
    error: statsError,
    refetch: refetchStats 
  } = useQuery<RadiologyStats>({
    queryKey: ['/api/radiologist/stats'],
    queryFn: async () => {
      const response = await fetch('/api/radiologist/stats', { 
        credentials: 'include' 
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to fetch stats: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    retry: 3,
    retryDelay: 1000,
    staleTime: 30000,
    refetchInterval: 60000,
    enabled: !!user?.id
  });

  // Enhanced pending scans query with error handling
  const { 
    data: pendingScans, 
    isLoading: pendingLoading, 
    error: pendingError,
    refetch: refetchPending 
  } = useQuery<ScanReview[], Error>({
    queryKey: ['/api/radiologist/pending-reviews'],
    queryFn: async () => {
      const response = await fetch('/api/radiologist/pending-reviews', { 
        credentials: 'include' 
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to fetch pending scans: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    retry: 3,
    retryDelay: 1000,
    staleTime: 15000,
    refetchInterval: 30000,
    enabled: !!user?.id
  });

  // Enhanced completed scans query with error handling
  const { 
    data: completedScans, 
    isLoading: completedLoading,
    error: completedError,
    refetch: refetchCompleted 
  } = useQuery<CompletedScan[]>({
    queryKey: ['/api/radiologist/completed-today'],
    queryFn: async () => {
      const response = await fetch('/api/radiologist/completed-today', { 
        credentials: 'include' 
      });
      if (!response.ok) {
        const errorText = await response.text();
        throw new Error(`Failed to fetch completed scans: ${response.status} ${errorText}`);
      }
      return response.json();
    },
    retry: 2,
    retryDelay: 1000,
    staleTime: 60000,
    refetchInterval: 120000,
    enabled: !!user?.id
  });

  // The registry's description of each model: status and measured performance,
  // shown beside the pre-analysis so a reviewer sees what the number rests on.
  const { data: modelCards } = useQuery<{ models: ModelCardLite[] }>({
    queryKey: ['/api/models/cards'],
    queryFn: async () => (await fetch('/api/models/cards', { credentials: 'include' })).json(),
    staleTime: 5 * 60 * 1000,
  });
  const cardFor = (scanType: string) => modelCards?.models?.find((m) => m.scanType === scanType);

  // Enhanced submit report mutation with proper error handling
  const submitReportMutation = useMutation({
    mutationFn: async ({ scanId, findings, recommendation, outcome, aiAgreement, disagreementReason, clinicianTriageLevel }: {
      scanId: number;
      findings: string;
      recommendation: string;
      outcome?: string;
      aiAgreement?: string;
      disagreementReason?: string;
      clinicianTriageLevel?: string;
    }) => {
      const response = await fetch(`/api/radiologist/scans/${scanId}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({
          findings,
          recommendation,
          ...(outcome ? { outcome } : {}),
          ...(aiAgreement ? { aiAgreement } : {}),
          ...(disagreementReason ? { disagreementReason } : {}),
          ...(clinicianTriageLevel ? { clinicianTriageLevel } : {}),
        })
      });
      const body = await response.json().catch(() => null);
      if (!response.ok) {
        // The one partial case: report in, outcome not. Say so, rather than
        // "failed", which would send them to write the report again.
        if (body?.reportSaved) {
          throw new Error(body.error);
        }
        throw new Error(`Failed to submit report: ${response.status} ${body?.error ?? ''}`);
      }
      return body;
    },
    onSuccess: (body: any) => {
      queryClient.invalidateQueries({ queryKey: ['/api/radiologist/pending-reviews'] });
      queryClient.invalidateQueries({ queryKey: ['/api/radiologist/completed-today'] });
      queryClient.invalidateQueries({ queryKey: ['/api/radiologist/stats'] });
      queryClient.invalidateQueries({ queryKey: ['/api/radiologist/awaiting-outcome'] });
      queryClient.invalidateQueries({ queryKey: ['/api/models/performance'] });
      resetReview();
      const verdict =
        body?.modelWasCorrect === true ? ' The model agreed with you.'
        : body?.modelWasCorrect === false ? ' The model disagreed with you; that is now on record.'
        : '';
      toast({
        title: body?.outcome ? 'Report and outcome recorded' : 'Report submitted',
        description: (body?.outcome ? 'Your read is recorded as a specialist review.' : 'Report submitted successfully') + verdict,
      });
    },
    onError: (error: unknown) => {
      const errorMessage = error instanceof Error ? error.message : 'Failed to submit report';
      toast({ 
        title: 'Error', 
        description: errorMessage, 
        variant: 'destructive' 
      });
    }
  });

  // Enhanced priority color function
  const getPriorityColor = (priority: string) => {
    switch (priority?.toLowerCase()) {
      case 'urgent': return 'bg-muted/60 text-red-800 border-border font-bold animate-pulse';
      case 'high': return 'bg-muted/60 text-foreground border-border font-semibold';
      case 'medium': return 'bg-muted/60 text-foreground border-border font-medium';
      case 'low': return 'bg-muted/60 text-foreground border-border font-medium';
      default: return 'bg-muted text-foreground border-border font-medium';
    }
  };

  // Loading state
  if (statsLoading || pendingLoading) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-purple-600 mx-auto mb-4"></div>
          <p className="text-foreground font-semibold">Loading radiologist workstation...</p>
        </div>
      </div>
    );
  }

  // Error state with retry options
  if (statsError || pendingError) {
    return (
      <div className="flex items-center justify-center h-64">
        <div className="text-center space-y-4">
          <AlertTriangle className="w-12 h-12 mx-auto text-red-400" />
          <div className="text-red-400 font-bold">Failed to load radiologist data</div>
          <p className="text-muted-foreground text-sm">
            {statsError?.message || pendingError?.message || 'Unknown error occurred'}
          </p>
          <div className="space-x-2">
            <Button 
              onClick={() => {
                refetchStats();
                refetchPending();
                refetchCompleted();
              }}
              className=""
            >
              <RefreshCw className="w-4 h-4 mr-2" />
              Retry
            </Button>
            <Button 
              onClick={() => window.location.reload()}
              variant="outline"
              className="border-border text-muted-foreground"
            >
              Refresh Page
            </Button>
          </div>
        </div>
      </div>
    );
  }

  // Safe data access with fallbacks. The measured fields fall back to null, not
  // to 0: "0 minutes median review time" is a claim, "—" says it is unknown.
  const safeStats: RadiologyStats = radiologyStats || {
    pendingReviews: 0,
    completedToday: 0,
    totalScansReviewed: 0,
    criticalCases: 0,
    meanAiConfidencePct: null,
    medianReviewHours: null,
    reviewsMeasured: 0
  };

  /** Renders a number that may not exist as a dash rather than as zero. */
  const orDash = (value: number | null | undefined, suffix = '') =>
    value === null || value === undefined ? '—' : `${value}${suffix}`;

  const safePendingScans = pendingScans || [];
  const safeCompletedScans = completedScans || [];

  const filteredPending = safePendingScans
    // Both fields are optional in the database. Calling .toLowerCase() on a
    // null scanType throws inside render, which unmounts the whole dashboard
    // into its error boundary the moment someone types in the search box.
    .filter(s => {
      if (!searchText) return true;
      const needle = searchText.toLowerCase();
      return (s.patientName ?? '').toLowerCase().includes(needle)
        || (s.scanType ?? '').toLowerCase().includes(needle);
    })
    .filter(s => priorityFilter === 'all' || s.priority === priorityFilter)
    .sort((a, b) => {
      if (sortBy === 'submittedAt') return new Date(b.submittedAt).getTime() - new Date(a.submittedAt).getTime();
      if (sortBy === 'priority') {
        // Most urgent first; within a level, whoever has waited longest.
        return (PRIORITY_RANK[b.priority] ?? 0) - (PRIORITY_RANK[a.priority] ?? 0)
          || new Date(a.submittedAt).getTime() - new Date(b.submittedAt).getTime();
      }
      if (sortBy === 'aiConfidence') return (b.aiConfidence ?? 0) - (a.aiConfidence ?? 0);
      return 0;
    });

  return (
    <div className="space-y-6">
      {/* Tiles on the workstation only; the queue and history pages are for
          working, and the sidebar badge already carries the queue size.
          Counts come from the stats endpoint alone: `|| list.length` used to
          substitute the number of completed scans *ever* when none were done
          today, under the label "Completed today". */}
      {(!hideLocalTabs || activeSection === 'overview') && (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          <StatTile
            label="Waiting for review"
            icon={FileText}
            value={formatStat(radiologyStats?.pendingReviews)}
            hint={`${safePendingScans.filter(s => s.priority === 'urgent').length} urgent`}
            tone={safePendingScans.some(s => s.priority === 'urgent') ? 'attention' : 'neutral'}
            onClick={() => goToSection('pending')}
          />
          <StatTile
            label="Reported today"
            icon={CheckCircle}
            value={formatStat(radiologyStats?.completedToday)}
            onClick={() => goToSection('completed')}
          />
          <StatTile
            label="Median review time"
            icon={Timer}
            value={orDash(safeStats.medianReviewHours, 'h')}
            hint={safeStats.reviewsMeasured > 0 ? `over ${safeStats.reviewsMeasured} reviews, last 30 days` : 'Not yet measurable'}
          />
          <StatTile
            label="Mean model confidence"
            icon={Brain}
            value={safeStats.meanAiConfidencePct === null ? '—' : `${safeStats.meanAiConfidencePct}%`}
            /* How sure the model was, not how often it was right. */
            hint="Not an accuracy figure"
          />
        </div>
      )}

      {/* Enhanced Radiologist Interface */}
      <Tabs value={activeSection} onValueChange={setActiveSection}>
        {/* The active trigger inherits bg-background from the shadcn default,
            which is white under the light theme — on a hardcoded slate-800 bar,
            with data-[state=active]:text-white on top, that rendered the
            selected tab as a blank white block. */}
        {!hideLocalTabs && (
        <TabsList className="grid w-full grid-cols-4 bg-card border-border">
          <TabsTrigger value="overview" className="text-muted-foreground data-[state=active]:bg-muted data-[state=active]:text-foreground">
            Workstation
          </TabsTrigger>
          <TabsTrigger value="pending" className="text-muted-foreground data-[state=active]:bg-muted data-[state=active]:text-foreground">
            Pending Reviews ({safePendingScans.length})
          </TabsTrigger>
          <TabsTrigger value="completed" className="text-muted-foreground data-[state=active]:bg-muted data-[state=active]:text-foreground">
            Completed ({safeCompletedScans.length})
          </TabsTrigger>
          {/* The step that turns predictions into measurements. Without it the
              platform can report what the models said and never whether they
              were right. */}
          <TabsTrigger value="outcomes" className="text-muted-foreground data-[state=active]:bg-muted data-[state=active]:text-foreground">
            Outcomes
          </TabsTrigger>
        </TabsList>
        )}

        <TabsContent value="overview" className="space-y-4">
          <div className="flex flex-wrap gap-2.5">
            <Button onClick={() => goToSection('pending')}>
              <FileText className="mr-2 h-4 w-4" /> Open reading queue
            </Button>
            <Button variant="outline" onClick={() => goToSection('completed')}>
              <CheckCircle className="mr-2 h-4 w-4" /> Completed reports
            </Button>
            <Button variant="outline" onClick={() => setActiveTab ? setActiveTab('google-ai') : undefined}>
              <Brain className="mr-2 h-4 w-4" /> Analyse a scan
            </Button>
            <Button variant="outline" onClick={() => setShowStatsModal(true)}>
              <TrendingUp className="mr-2 h-4 w-4" /> Statistics
            </Button>
          </div>

          {/*
            A "Today's Productivity" panel stood here. It repeated the tiles
            above, and its "Scans in the queue" added today's completed reports
            to the pending ones, with `|| list.length` falling back to every
            completed scan ever when none were done today.
          */}
          <div className="grid grid-cols-1 gap-6">
            <Card className="bg-card border-border">
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-foreground">
                  <Scan className="w-5 h-5" />
                  Recent High-Priority Cases
                </CardTitle>
              </CardHeader>
              <CardContent>
                <div className="space-y-3">
                  {safePendingScans
                    .filter(scan => scan.priority === 'urgent' || scan.priority === 'high')
                    .slice(0, 4)
                    .map((scan) => (
                      <div key={scan.id} className="flex items-center justify-between p-3 bg-muted rounded-lg hover:bg-muted transition-colors">
                        <div className="flex-1">
                          <div className="flex items-center gap-2 mb-1">
                            <span className="font-medium text-foreground">{scan.patientName}</span>
                            <Badge className={getPriorityColor(scan.priority)}>
                              {scan.priority}
                            </Badge>
                          </div>
                          <p className="text-sm text-muted-foreground">{scan.scanType}</p>
                          <p className="text-xs text-muted-foreground">
                            AI: {scan.aiPrediction}
                            {scan.aiConfidence != null && ` (${scan.aiConfidence}% confidence)`}
                          </p>
                        </div>
                        <Button 
                          variant="outline" 
                          size="sm"
                          onClick={() => setSelectedScan(scan)}
                          className="border-border text-muted-foreground hover:bg-muted"
                        >
                          <Eye className="w-4 h-4" />
                        </Button>
                      </div>
                    ))}
                  {safePendingScans.filter(s => s.priority === 'urgent' || s.priority === 'high').length === 0 && (
                    <div className="text-center text-muted-foreground py-4">
                      No high-priority cases pending
                    </div>
                  )}
                </div>
              </CardContent>
            </Card>
          </div>
        </TabsContent>

        <TabsContent value="pending" className="space-y-4">
          <section className="rounded-xl border border-border bg-card">
            <div className="flex flex-wrap items-center gap-3 border-b border-border px-5 py-4">
              <div className="mr-auto">
                <h2 className="text-sm font-semibold text-foreground">Waiting for review</h2>
                {/* The size of the queue, not of the search result. */}
                <p className="text-xs text-muted-foreground">
                  {safePendingScans.length} scan{safePendingScans.length === 1 ? '' : 's'}
                  {filteredPending.length !== safePendingScans.length && ` · ${filteredPending.length} shown`}
                </p>
              </div>
              <input
                aria-label="Search patient or scan type"
                placeholder="Search patient or scan type"
                value={searchText}
                onChange={(e) => setSearchText(e.target.value)}
                className="h-9 w-56 rounded-md border border-input bg-background px-3 text-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <select
                aria-label="Filter by priority"
                value={priorityFilter}
                onChange={(e) => setPriorityFilter(e.target.value as any)}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
              >
                <option value="all">All priorities</option>
                <option value="urgent">Urgent</option>
                <option value="high">Priority</option>
                <option value="medium">Indeterminate</option>
                <option value="low">Routine</option>
              </select>
              <select
                aria-label="Sort"
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="h-9 rounded-md border border-input bg-background px-2 text-sm text-foreground"
              >
                <option value="priority">Most urgent first</option>
                <option value="submittedAt">Newest first</option>
                <option value="aiConfidence">Model confidence</option>
              </select>
              <Button onClick={() => refetchPending()} variant="outline" size="sm" aria-label="Refresh queue">
                <RefreshCw className="h-4 w-4" />
              </Button>
            </div>

            {pendingError ? (
              <div className="px-5 py-10 text-center">
                <AlertTriangle className="mx-auto mb-3 h-8 w-8 text-red-500" />
                <p className="text-sm font-medium text-foreground">The queue could not be loaded</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {(pendingError as Error)?.message || 'Unknown error'}. An empty queue here would not mean nothing is waiting.
                </p>
                <Button className="mt-4" variant="outline" onClick={handleRefreshPending}>Try again</Button>
              </div>
            ) : filteredPending.length === 0 ? (
              <div className="px-5 py-12 text-center">
                <CheckCircle className="mx-auto mb-3 h-8 w-8 text-muted-foreground" />
                {safePendingScans.length === 0 ? (
                  <>
                    <p className="text-sm font-medium text-foreground">Nothing is waiting for review</p>
                    <p className="mt-1 text-sm text-muted-foreground">New scans appear here as they arrive.</p>
                  </>
                ) : (
                  <>
                    <p className="text-sm font-medium text-foreground">No scans match this search or filter</p>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {safePendingScans.length} scan{safePendingScans.length === 1 ? ' is' : 's are'} waiting. Clear the filters to see them.
                    </p>
                  </>
                )}
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-border text-left text-xs font-medium uppercase tracking-wide text-muted-foreground">
                      <th scope="col" className="px-5 py-2.5">Priority</th>
                      <th scope="col" className="px-3 py-2.5">Patient</th>
                      <th scope="col" className="px-3 py-2.5">Scan</th>
                      <th scope="col" className="px-3 py-2.5">Pre-analysis</th>
                      <th scope="col" className="px-3 py-2.5 text-right">Waiting</th>
                      <th scope="col" className="px-5 py-2.5"><span className="sr-only">Action</span></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border">
                    {filteredPending.map((scan) => (
                      <tr
                        key={scan.id}
                        className="cursor-pointer transition-colors hover:bg-muted/50"
                        onClick={() => setSelectedScan(scan)}
                      >
                        <td className="px-5 py-3">
                          <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${PRIORITY_CLASS[scan.priority] ?? PRIORITY_CLASS.low}`}>
                            {PRIORITY_LABEL[scan.priority] ?? scan.priority}
                          </span>
                        </td>
                        <td className="px-3 py-3 font-medium text-foreground">{scan.patientName}</td>
                        <td className="px-3 py-3 capitalize text-muted-foreground">{scan.scanType.replace(/_/g, ' ')}</td>
                        <td className="px-3 py-3">
                          {/* Two different situations, never drawn alike: a model
                              call to check, or no automated analysis at all. */}
                          {scan.awaitingManualReview || !scan.modelRan ? (
                            <span className="text-muted-foreground">No model · your read only</span>
                          ) : (
                            <span className="text-foreground">
                              {scan.aiConfidence != null ? `${scan.aiConfidence}% model confidence` : 'Model call recorded'}
                            </span>
                          )}
                        </td>
                        <td className="px-3 py-3 text-right tabular-nums text-muted-foreground">{waitingFor(scan.submittedAt)}</td>
                        <td className="px-5 py-3 text-right">
                          <Button size="sm" variant="outline" onClick={(e) => { e.stopPropagation(); setSelectedScan(scan); }}>
                            Review
                          </Button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </section>
        </TabsContent>

        <TabsContent value="completed" className="space-y-4">
          <Card className="bg-card border-border">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-foreground">Today's Completed Reviews</CardTitle>
                  <div className="text-sm text-muted-foreground">
                    {safeCompletedScans.length} scans completed today
                  </div>
                </div>
                <Button
                  onClick={() => refetchCompleted()}
                  variant="outline"
                  size="sm"
                  className="border-border text-muted-foreground"
                >
                  <RefreshCw className="w-4 h-4 mr-2" />
                  Refresh
                </Button>
              </div>
            </CardHeader>
            <CardContent>
              {completedError ? (
                <div className="text-center py-8">
                  <AlertTriangle className="w-12 h-12 mx-auto mb-4 text-red-400" />
                  <h3 className="text-lg font-medium text-red-400 mb-2">Failed to Load Completed Reviews</h3>
                  <p className="text-muted-foreground mb-4">{completedError ? (completedError as Error).message || 'Unknown error' : 'Unknown error'}</p>
                  <Button 
                    onClick={handleRefreshCompleted} 
                    className="bg-red-600 hover:bg-red-700"
                  >
                    Try Again
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {safeCompletedScans.map((scan) => (
                    <div key={scan.id} className="border border-border rounded-lg p-4 space-y-2 bg-muted">
                      <div className="flex items-center justify-between">
                        <div>
                          <h4 className="font-medium text-foreground">{scan.patientName}</h4>
                          <p className="text-sm text-muted-foreground">{scan.scanType}</p>
                        </div>
                        <div className="text-right">
                          <div className="text-sm text-muted-foreground">
                            Completed: {new Date(scan.completedAt).toLocaleTimeString()}
                          </div>
                          {/* Read scan.aiAccuracy, which the server renamed to
                              aiConfidencePct because it is confidence, not a
                              measured accuracy. It printed "AI Accuracy: %". */}
                          {scan.aiConfidencePct != null && (
                            <div className="flex items-center gap-1">
                              <Star className="w-3 h-3 text-yellow-500" />
                              <span className="text-xs text-muted-foreground">
                                AI confidence: {scan.aiConfidencePct}%
                              </span>
                            </div>
                          )}
                        </div>
                      </div>
                      
                      {/* What the reviewer made of the model's call. */}
                      {scan.aiAgreement && (
                        <div className="flex flex-wrap items-center gap-2 text-xs">
                          <span className={`rounded-full border px-2 py-0.5 font-medium ${
                            scan.aiAgreement === 'disagree'
                              ? 'border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-800/60 dark:bg-amber-950/50 dark:text-amber-200'
                              : 'border-border bg-card text-muted-foreground'
                          }`}>
                            {scan.aiAgreement === 'agree' ? 'Agreed with model'
                              : scan.aiAgreement === 'disagree' ? 'Disagreed with model' : 'No model result'}
                          </span>
                          {scan.clinicianTriageLevel && (
                            <span className="rounded-full border border-border bg-card px-2 py-0.5 text-muted-foreground">
                              Priority set to {PRIORITY_LABEL[scan.clinicianTriageLevel]?.toLowerCase() ?? scan.clinicianTriageLevel}
                            </span>
                          )}
                          {scan.modelVersion && <span className="text-muted-foreground">{scan.modelVersion}</span>}
                        </div>
                      )}
                      {scan.aiDisagreementReason && (
                        <p className="text-xs text-muted-foreground">Reason: {scan.aiDisagreementReason}</p>
                      )}
                      <div className="bg-muted p-3 rounded">
                        <div className="text-sm font-medium mb-1 text-muted-foreground">Findings:</div>
                        <p className="text-sm text-foreground">
                          {scan.findings || 'No findings were recorded.'}
                        </p>
                      </div>
                      
                      {/* Drawn unconditionally, so a scan with no recommendation
                          got an empty green panel headed "Recommendation:" --
                          which reads as a recommendation that says nothing. */}
                      {scan.recommendation && (
                        <div className="rounded border border-border p-3">
                          <div className="mb-1 text-sm font-medium text-muted-foreground">Recommendation:</div>
                          <p className="text-sm text-foreground">{scan.recommendation}</p>
                        </div>
                      )}
                    </div>
                  ))}
                  {safeCompletedScans.length === 0 && (
                    <div className="text-center text-muted-foreground py-8">
                      <CheckCircle className="w-16 h-16 mx-auto mb-4 opacity-50" />
                      <p className="font-medium">No completed reviews today</p>
                      <p className="text-sm">Reviews will appear here once completed.</p>
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
        </TabsContent>


        <TabsContent value="outcomes" className="space-y-4">
          <OutcomeReviewPanel />
        </TabsContent>

      </Tabs>

      {/*
        Scan review: the image on the left, the model's pre-analysis and the
        reviewer's assessment on the right, so the call being checked is never
        out of sight of the image it was made on.
      */}
      <Dialog open={!!selectedScan} onOpenChange={(open) => { if (!open) resetReview(); }}>
        <DialogContent aria-describedby={undefined} className="max-w-6xl max-h-[92vh] overflow-y-auto p-0">
          {selectedScan && (() => {
            const card = cardFor(selectedScan.scanType);
            const modelRan = !!selectedScan.modelRan && !selectedScan.awaitingManualReview;
            const needsAgreement = modelRan && !aiAgreement;
            const needsReason = aiAgreement === 'disagree' && !disagreementReason.trim();
            const canSubmit = !!findings.trim() && !!reportText.trim() && !needsAgreement && !needsReason && !submitReportMutation.isPending;
            return (
              <>
                <DialogHeader className="border-b border-border px-6 py-4">
                  <DialogTitle className="flex flex-wrap items-center gap-3 text-base">
                    <span className="text-foreground">{selectedScan.patientName}</span>
                    <span className="capitalize text-muted-foreground font-normal">{selectedScan.scanType.replace(/_/g, ' ')}</span>
                    <span className={`inline-flex rounded-full border px-2 py-0.5 text-xs font-medium ${PRIORITY_CLASS[selectedScan.priority] ?? PRIORITY_CLASS.low}`}>
                      {PRIORITY_LABEL[selectedScan.priority] ?? selectedScan.priority}
                    </span>
                    <span className="text-xs font-normal text-muted-foreground">
                      Waiting {waitingFor(selectedScan.submittedAt)} · submitted {new Date(selectedScan.submittedAt).toLocaleString()}
                    </span>
                  </DialogTitle>
                </DialogHeader>

                <div className="grid gap-0 lg:grid-cols-[1.15fr_1fr]">
                  {/* ── Image ── */}
                  <div className="space-y-4 border-b border-border p-6 lg:border-b-0 lg:border-r">
                    <div className="overflow-hidden rounded-lg border border-border bg-black">
                      {selectedScan.hasImage === false ? (
                        <div className="bg-card p-10 text-center">
                          <Image className="mx-auto mb-3 h-10 w-10 text-muted-foreground" />
                          <p className="text-sm font-medium text-foreground">No image stored</p>
                          <p className="mx-auto mt-1 max-w-sm text-xs text-muted-foreground">
                            Any report written here rests on the record alone.
                          </p>
                        </div>
                      ) : (
                        <img
                          src={`/api/scans/${selectedScan.id}/image`}
                          alt={`${selectedScan.scanType} scan for ${selectedScan.patientName}`}
                          className="max-h-[55vh] w-full object-contain"
                        />
                      )}
                    </div>
                    {selectedScan.hasImage !== false && (
                      <ScanExplanation scanId={selectedScan.id} hasModelResult={modelRan && selectedScan.aiConfidence != null} />
                    )}
                  </div>

                  {/* ── Pre-analysis and assessment ── */}
                  <div className="space-y-5 p-6">
                    <section className="rounded-lg border border-border">
                      <div className="flex items-center justify-between gap-3 border-b border-border px-4 py-2.5">
                        <h3 className="flex items-center gap-2 text-sm font-semibold text-foreground">
                          <Brain className="h-4 w-4 text-muted-foreground" /> Model pre-analysis
                        </h3>
                        {modelRan && card?.status && (
                          <span className="rounded-full border border-border px-2 py-0.5 text-[11px] font-medium text-muted-foreground">
                            {card.status === 'VALIDATION' ? 'Under validation' : card.status === 'CURRENT' ? 'Internally validated' : card.status}
                          </span>
                        )}
                      </div>
                      {modelRan ? (
                        <div className="space-y-2 px-4 py-3 text-sm">
                          <p className="text-foreground">{selectedScan.aiPrediction}</p>
                          <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs text-muted-foreground">
                            <dt>Model</dt><dd className="text-foreground">{selectedScan.modelVersion ?? 'Not recorded'}</dd>
                            <dt>Confidence</dt><dd className="text-foreground">{selectedScan.aiConfidence != null ? `${selectedScan.aiConfidence}% (not accuracy)` : 'Not recorded'}</dd>
                            {card?.evaluation && (
                              <>
                                <dt>Measured on test set</dt>
                                <dd className="text-foreground">
                                  sensitivity {(card.evaluation.sensitivity * 100).toFixed(1)}%, specificity {(card.evaluation.specificity * 100).toFixed(1)}%
                                </dd>
                              </>
                            )}
                          </dl>
                          <p className="text-xs text-muted-foreground">
                            Decision support for your review, not a diagnosis. Limitations are on the model card.
                          </p>
                        </div>
                      ) : (
                        <div className="px-4 py-3 text-sm">
                          <p className="font-medium text-foreground">No automated analysis</p>
                          <p className="mt-1 text-xs text-muted-foreground">
                            No validated model could run on this scan, so it carries no AI result. It depends entirely on your read.
                          </p>
                        </div>
                      )}
                    </section>

                    {modelRan && (
                      <fieldset className="space-y-2.5">
                        <legend className="text-sm font-medium text-foreground">
                          Do you agree with the pre-analysis? <span className="text-red-600 dark:text-red-400">*</span>
                        </legend>
                        <div className="grid grid-cols-2 gap-2">
                          {(['agree', 'disagree'] as const).map((v) => (
                            <button
                              key={v}
                              type="button"
                              aria-pressed={aiAgreement === v}
                              onClick={() => setAiAgreement(v)}
                              className={`rounded-md border px-3 py-2 text-sm font-medium transition-colors ${
                                aiAgreement === v
                                  ? 'border-primary bg-primary/10 text-foreground'
                                  : 'border-border bg-card text-muted-foreground hover:bg-muted'
                              }`}
                            >
                              {v === 'agree' ? 'Agree' : 'Disagree'}
                            </button>
                          ))}
                        </div>
                        {aiAgreement === 'disagree' && (
                          <div>
                            <Label htmlFor="disagreement-reason" className="text-xs text-muted-foreground">
                              Why? Recorded with the model version so disagreements can be studied. <span className="text-red-600 dark:text-red-400">*</span>
                            </Label>
                            <Textarea
                              id="disagreement-reason"
                              value={disagreementReason}
                              onChange={(e) => setDisagreementReason(e.target.value)}
                              rows={2}
                              className="mt-1.5"
                              placeholder="What the model got wrong"
                            />
                          </div>
                        )}
                      </fieldset>
                    )}

                    <div>
                      <Label htmlFor="triage-override" className="text-sm font-medium text-foreground">
                        Priority <span className="font-normal text-muted-foreground">(change only to override)</span>
                      </Label>
                      <select
                        id="triage-override"
                        value={triageOverride}
                        onChange={(e) => setTriageOverride(e.target.value as any)}
                        className="mt-1.5 h-9 w-full rounded-md border border-input bg-background px-2 text-sm text-foreground"
                      >
                        <option value="">Keep: {PRIORITY_LABEL[selectedScan.priority] ?? selectedScan.priority}</option>
                        <option value="high">Priority review</option>
                        <option value="medium">Indeterminate</option>
                        <option value="low">Routine</option>
                      </select>
                    </div>

                    <div>
                      <Label htmlFor="findings" className="text-sm font-medium text-foreground">Findings <span className="text-red-600 dark:text-red-400">*</span></Label>
                      <Textarea id="findings" value={findings} onChange={(e) => setFindings(e.target.value)} rows={4} className="mt-1.5" placeholder="What you see" />
                    </div>
                    <div>
                      <Label htmlFor="recommendation" className="text-sm font-medium text-foreground">Recommendation <span className="text-red-600 dark:text-red-400">*</span></Label>
                      <Textarea id="recommendation" value={reportText} onChange={(e) => setReportText(e.target.value)} rows={3} className="mt-1.5" placeholder="Next step for the referring clinician" />
                    </div>

                    {/* The adjudication: asked once, at the moment the reviewer
                        knows. Append-only; pathology recorded later outranks it. */}
                    <div>
                      <div className="text-sm font-medium text-foreground">
                        Your call <span className="font-normal text-muted-foreground">(optional, recorded as specialist review)</span>
                      </div>
                      <div className="mt-1.5 grid grid-cols-3 gap-2">
                        {([['malignant', 'Malignant'], ['benign', 'Benign'], ['indeterminate', 'Indeterminate']] as const).map(([value, label]) => (
                          <button
                            key={value}
                            type="button"
                            aria-pressed={reportOutcome === value}
                            onClick={() => setReportOutcome(reportOutcome === value ? '' : value)}
                            className={`rounded-md border px-3 py-2 text-sm transition-colors ${
                              reportOutcome === value
                                ? 'border-primary bg-primary/10 text-foreground font-medium'
                                : 'border-border bg-card text-muted-foreground hover:bg-muted'
                            }`}
                          >
                            {label}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-3 border-t border-border pt-4">
                      <p className="text-xs text-muted-foreground">
                        {needsAgreement ? 'Say whether you agree with the model first.'
                          : needsReason ? 'Give a reason for disagreeing.'
                          : !findings.trim() || !reportText.trim() ? 'Findings and a recommendation are required.'
                          : 'Signed with your name and the time.'}
                      </p>
                      <div className="flex gap-2">
                        <Button variant="outline" onClick={resetReview}>Cancel</Button>
                        <Button
                          disabled={!canSubmit}
                          onClick={() =>
                            submitReportMutation.mutate({
                              scanId: selectedScan.id,
                              findings,
                              recommendation: reportText,
                              ...(reportOutcome ? { outcome: reportOutcome } : {}),
                              ...(modelRan && aiAgreement ? { aiAgreement } : {}),
                              ...(aiAgreement === 'disagree' ? { disagreementReason: disagreementReason.trim() } : {}),
                              ...(triageOverride ? { clinicianTriageLevel: triageOverride } : {}),
                            })
                          }
                        >
                          {submitReportMutation.isPending ? 'Signing off…' : 'Sign off report'}
                        </Button>
                      </div>
                    </div>
                  </div>
                </div>
              </>
            );
          })()}
        </DialogContent>
      </Dialog>

      {/* Stats Modal */}
      <Dialog open={showStatsModal} onOpenChange={setShowStatsModal}>
        <DialogContent aria-describedby={undefined} className="bg-card border-border max-w-4xl">
          <DialogHeader>
            <DialogTitle className="text-foreground flex items-center">
              <TrendingUp className="w-5 h-5 mr-2" />
              Radiologist Performance Statistics
            </DialogTitle>
          </DialogHeader>
          <div className="space-y-6">
            <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
              <div className="bg-muted p-4 rounded-lg text-center">
                <div className="text-2xl font-bold text-foreground">{safeStats.pendingReviews}</div>
                <div className="text-sm text-muted-foreground">Pending Reviews</div>
              </div>
              <div className="bg-muted p-4 rounded-lg text-center">
                <div className="text-2xl font-bold text-foreground">{safeStats.completedToday}</div>
                <div className="text-sm text-muted-foreground">Completed Today</div>
              </div>
              <div className="bg-muted p-4 rounded-lg text-center">
                <div className="text-2xl font-bold text-foreground">
                  {safeStats.meanAiConfidencePct === null ? '—' : `${safeStats.meanAiConfidencePct}%`}
                </div>
                <div className="text-sm text-muted-foreground">Mean AI Confidence</div>
              </div>
              <div className="bg-muted p-4 rounded-lg text-center">
                <div className="text-2xl font-bold text-foreground">
                  {orDash(safeStats.medianReviewHours, 'h')}
                </div>
                <div className="text-sm text-muted-foreground">Median Review Time</div>
              </div>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <div className="bg-muted p-4 rounded-lg">
                <h3 className="text-foreground font-medium mb-3">Performance Metrics</h3>
                <div className="space-y-2">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Total Scans Reviewed</span>
                    <span className="text-foreground">{safeStats.totalScansReviewed}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Critical Cases</span>
                    <span className="text-red-400">{safeStats.criticalCases}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Reviews measured (30d)</span>
                    <span className="text-blue-400">{safeStats.reviewsMeasured}</span>
                  </div>
                  {/*
                    An "Accuracy Rate: 96%" row stood here, from a literal.
                    Accuracy on this deployment is a comparison against confirmed
                    outcomes and is reported where those live, with its
                    denominator and interval attached.
                  */}
                  <div className="flex justify-between items-start gap-2 pt-2 border-t border-border">
                    <span className="text-muted-foreground">Model accuracy</span>
                    <span className="text-muted-foreground text-right text-xs max-w-[60%]">
                      Measured from confirmed outcomes, not from this queue. See the
                      model performance panel.
                    </span>
                  </div>
                </div>
              </div>
              <div className="bg-muted p-4 rounded-lg">
                <h3 className="text-foreground font-medium mb-3">Quick Actions</h3>
                <div className="space-y-2">
                  <Button 
                    onClick={() => {
                      refetchStats();
                      refetchPending();
                      refetchCompleted();
                      toast({ title: "Statistics Updated", description: "Data refreshed successfully." });
                    }}
                    className="w-full"
                    size="sm"
                  >
                    <RefreshCw className="w-4 h-4 mr-2" />
                    Refresh Data
                  </Button>
                  <Button 
                    onClick={() => {
                      setShowStatsModal(false);
                      goToSection('pending');
                    }}
                    className="w-full"
                    size="sm"
                  >
                    <FileText className="w-4 h-4 mr-2" />
                    View Pending
                  </Button>
                </div>
              </div>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}