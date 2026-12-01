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
}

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
  const [sortBy, setSortBy] = useState<'submittedAt' | 'priority' | 'aiConfidence'>('submittedAt');
  const [selectedScan, setSelectedScan] = useState<ScanReview | null>(null);
  const [reportText, setReportText] = useState('');
  const [findings, setFindings] = useState('');
  /** The radiologist's own call, recorded as a specialist_review outcome with the report. */
  const [reportOutcome, setReportOutcome] = useState<'malignant' | 'benign' | 'indeterminate' | ''>('');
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

  // Enhanced submit report mutation with proper error handling
  const submitReportMutation = useMutation({
    mutationFn: async ({ scanId, findings, recommendation, outcome }: {
      scanId: number;
      findings: string;
      recommendation: string;
      outcome?: string;
    }) => {
      const response = await fetch(`/api/radiologist/scans/${scanId}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ findings, recommendation, ...(outcome ? { outcome } : {}) })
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
      setSelectedScan(null);
      setReportText('');
      setFindings('');
      setReportOutcome('');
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
        const order: Record<string, number> = { urgent: 3, high: 2, medium: 1, low: 0 };
        return (order[b.priority] ?? 0) - (order[a.priority] ?? 0);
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
          <Card className="bg-card border-border">
            <CardHeader>
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-foreground">Pending Scan Reviews</CardTitle>
                  {/* Said "{filteredPending.length} scans awaiting review",
                      which drops as you type -- reporting the search result as
                      though it were the size of the queue. */}
                  <div className="text-sm text-muted-foreground">
                    {safePendingScans.length} scan
                    {safePendingScans.length === 1 ? '' : 's'} awaiting review
                    {filteredPending.length !== safePendingScans.length &&
                      ` · ${filteredPending.length} shown`}
                  </div>
                </div>
                <Button
                  onClick={() => refetchPending()}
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
              <div className="grid grid-cols-1 md:grid-cols-4 gap-3 mb-4">
                <input
                  placeholder="Search patient or scan type..."
                  value={searchText}
                  onChange={(e) => setSearchText(e.target.value)}
                  className="bg-muted border border-border rounded px-3 py-2 text-foreground outline-none"
                />
                <select
                  value={priorityFilter}
                  onChange={(e) => setPriorityFilter(e.target.value as any)}
                  className="bg-muted border border-border rounded px-3 py-2 text-foreground"
                >
                  <option value="all">All priorities</option>
                  <option value="urgent">Urgent</option>
                  <option value="high">High</option>
                  <option value="medium">Medium</option>
                  <option value="low">Low</option>
                </select>
                <select
                  value={sortBy}
                  onChange={(e) => setSortBy(e.target.value as any)}
                  className="bg-muted border border-border rounded px-3 py-2 text-foreground"
                >
                  <option value="submittedAt">Sort: Newest</option>
                  <option value="priority">Sort: Priority</option>
                  <option value="aiConfidence">Sort: AI Confidence</option>
                </select>
              </div>
              {pendingError ? (
                <div className="text-center py-8">
                  <AlertTriangle className="w-12 h-12 mx-auto mb-4 text-red-400" />
                  <h3 className="text-lg font-medium text-red-400 mb-2">Failed to Load Pending Reviews</h3>
                  <p className="text-muted-foreground mb-4">{pendingError ? (pendingError as Error).message || 'Unknown error' : 'Unknown error'}</p>
                  <Button 
                    onClick={handleRefreshPending} 
                    className="bg-red-600 hover:bg-red-700"
                  >
                    Try Again
                  </Button>
                </div>
              ) : (
                <div className="space-y-4">
                  {filteredPending.map((scan) => (
                    <div key={scan.id} className="border border-border rounded-lg p-4 space-y-3 bg-muted hover:bg-muted transition-colors">
                      <div className="flex items-center justify-between">
                        <div className="flex items-center gap-3">
                          <div>
                            <h4 className="font-medium text-foreground">{scan.patientName}</h4>
                            <p className="text-sm text-muted-foreground">{scan.scanType}</p>
                          </div>
                          <Badge className={getPriorityColor(scan.priority)}>
                            {scan.priority}
                          </Badge>
                        </div>
                        <div className="text-right">
                          <div className="text-sm text-muted-foreground">
                            Submitted: {new Date(scan.submittedAt).toLocaleDateString()}
                          </div>
                          {/* Rendered "Dr. {null}" -- a bare "Dr." -- on every
                              row. A scan records no referring doctor, so there
                              is nothing to show unless one day there is. */}
                          {scan.referringDoctor && (
                            <div className="text-sm text-muted-foreground">
                              Dr. {scan.referringDoctor}
                            </div>
                          )}
                        </div>
                      </div>
                      
                      {/*
                        A scan that no model could analyse is not an AI analysis.
                        Both cases were drawn in the same blue "AI Analysis" box,
                        so "No AI result - automated analysis unavailable" was
                        presented as though it were a finding, with "(Confidence:
                        %)" after it. They are different situations and the queue
                        should not make a radiologist read carefully to tell them
                        apart.
                      */}
                      {scan.awaitingManualReview ? (
                        <div className="bg-amber-900/20 p-3 rounded border border-amber-700">
                          <div className="flex items-center gap-2 mb-1">
                            <AlertTriangle className="w-4 h-4 text-amber-400" />
                            <span className="text-sm font-medium text-amber-300">
                              No automated analysis
                            </span>
                          </div>
                          <p className="text-sm text-amber-200">
                            No model could run on this scan, so it carries no AI
                            result. It depends entirely on your read.
                          </p>
                        </div>
                      ) : (
                        <div className="bg-blue-900/20 p-3 rounded border border-blue-700">
                          <div className="flex items-center gap-2 mb-1">
                            <Brain className="w-4 h-4 text-blue-400" />
                            <span className="text-sm font-medium text-blue-300">AI Analysis</span>
                          </div>
                          <p className="text-sm text-blue-200">
                            {scan.aiPrediction}
                            {scan.aiConfidence == null
                              ? ' (confidence not recorded)'
                              : ` (Confidence: ${scan.aiConfidence}%)`}
                          </p>
                        </div>
                      )}

                      <div className="flex gap-2">
                        <Button 
                          className="flex-1"
                          onClick={() => setSelectedScan(scan)}
                        >
                          <Image className="w-4 h-4 mr-2" />
                          Open Viewer
                        </Button>
                        <Button 
                          variant="outline"
                          onClick={() => {
                            setSelectedScan(scan);
                            setReportText('');
                            setFindings('');
                          }}
                          className="border-border text-muted-foreground hover:bg-muted"
                        >
                          <FileText className="w-4 h-4 mr-2" />
                          Add Report
                        </Button>
                      </div>
                    </div>
                  ))}
                  {/*
                    Tested safePendingScans while the list above renders
                    filteredPending, so a search or priority filter that matched
                    nothing produced neither rows nor a message -- a blank panel
                    that looks like a failed load. The two cases also want
                    different words: "nothing to review" and "nothing matches
                    what you typed" are not the same news.
                  */}
                  {filteredPending.length === 0 && (
                    <div className="text-center text-muted-foreground py-8">
                      <Scan className="w-16 h-16 mx-auto mb-4 opacity-50" />
                      {safePendingScans.length === 0 ? (
                        <>
                          <p className="font-medium">No pending reviews at this time</p>
                          <p className="text-sm">Great work! You're all caught up.</p>
                        </>
                      ) : (
                        <>
                          <p className="font-medium">
                            No scans match this search or filter
                          </p>
                          <p className="text-sm">
                            {safePendingScans.length} scan
                            {safePendingScans.length === 1 ? ' is' : 's are'} awaiting
                            review. Clear the filters to see them.
                          </p>
                        </>
                      )}
                    </div>
                  )}
                </div>
              )}
            </CardContent>
          </Card>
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
                        <div className="bg-green-900/20 p-3 rounded border border-green-700">
                          <div className="text-sm font-medium mb-1 text-green-300">Recommendation:</div>
                          <p className="text-sm text-green-200">{scan.recommendation}</p>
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

      {/* Enhanced Scan Review Modal */}
      <Dialog open={!!selectedScan} onOpenChange={() => { setSelectedScan(null); setReportOutcome(''); }}>
        <DialogContent aria-describedby={undefined} className="bg-card border-border max-w-4xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle className="text-foreground flex items-center">
              <Brain className="w-5 h-5 mr-2" />
              Scan Review - {selectedScan?.patientName}
            </DialogTitle>
          </DialogHeader>
          {selectedScan && (
            <div className="space-y-4">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <Label className="text-muted-foreground">Patient</Label>
                  <p className="text-foreground font-medium">{selectedScan.patientName}</p>
                </div>
                <div>
                  <Label className="text-muted-foreground">Scan Type</Label>
                  <p className="text-foreground">{selectedScan.scanType}</p>
                </div>
                <div>
                  <Label className="text-muted-foreground">Priority</Label>
                  <Badge className={getPriorityColor(selectedScan.priority)}>
                    {selectedScan.priority}
                  </Badge>
                </div>
                <div>
                  <Label className="text-muted-foreground">Referring Doctor</Label>
                  {/* "Dr. " followed by nothing, on every scan. */}
                  <p className="text-foreground">
                    {selectedScan.referringDoctor
                      ? `Dr. ${selectedScan.referringDoctor}`
                      : 'Not recorded'}
                  </p>
                </div>
                <div>
                  <Label className="text-muted-foreground">Submitted</Label>
                  <p className="text-foreground">{new Date(selectedScan.submittedAt).toLocaleDateString()}</p>
                </div>
              </div>
              
              {/*
                The image.

                This dialog is what the button labelled "Open Viewer" opens, and
                it contained no viewer: patient details, the AI verdict and two
                textareas. A radiologist was being asked to write findings on a
                scan the interface never showed them.

                GET /api/scans/:id/image already existed and enforces its own
                access check; nothing was calling it from here.
              */}
              <div className="rounded border border-border bg-background overflow-hidden">
                {selectedScan.hasImage === false ? (
                  <div className="p-8 text-center">
                    <Image className="w-10 h-10 mx-auto mb-3 text-muted-foreground" />
                    <p className="text-sm font-medium text-muted-foreground">No image stored</p>
                    <p className="mt-1 text-xs text-muted-foreground max-w-sm mx-auto">
                      This scan has no image on file, so there is nothing to display.
                      Any report written here rests on the record alone.
                    </p>
                  </div>
                ) : (
                  <img
                    src={`/api/scans/${selectedScan.id}/image`}
                    alt={`${selectedScan.scanType} scan for ${selectedScan.patientName}`}
                    className="w-full max-h-[45vh] object-contain bg-black"
                  />
                )}
              </div>

              {/*
                Where the model looked. Built into the inference service from
                the start and never requested by any client until this. Hidden
                when there is no image, since there is nothing to draw over.
              */}
              {selectedScan.hasImage !== false && (
                <ScanExplanation
                  scanId={selectedScan.id}
                  hasModelResult={!selectedScan.awaitingManualReview && selectedScan.aiConfidence != null}
                />
              )}

              <div className="bg-blue-900/20 p-4 rounded border border-blue-700">
                <div className="flex items-center gap-2 mb-2">
                  <Brain className="w-4 h-4 text-blue-400" />
                  <span className="text-blue-300 font-medium">AI Analysis</span>
                </div>
                <p className="text-blue-200">{selectedScan.aiPrediction}</p>
                <p className="text-blue-300 text-sm mt-1">
                  {selectedScan.aiConfidence == null
                    ? 'Confidence not recorded'
                    : `Confidence: ${selectedScan.aiConfidence}%`}
                </p>
              </div>

              <div className="space-y-4">
                <div>
                  <Label className="text-foreground">Clinical Findings</Label>
                  <Textarea
                    value={findings}
                    onChange={(e) => setFindings(e.target.value)}
                    placeholder="Enter your clinical findings..."
                    className="bg-muted border-border text-foreground mt-2"
                    rows={4}
                  />
                </div>
                <div>
                  <Label className="text-foreground">Recommendation</Label>
                  <Textarea
                    value={reportText}
                    onChange={(e) => setReportText(e.target.value)}
                    placeholder="Enter your recommendations..."
                    className="bg-muted border-border text-foreground mt-2"
                    rows={3}
                  />
                </div>

                {/*
                  What is it? Asked here, once, at the moment the radiologist
                  knows — not later in another tab. This is the row the
                  production-accuracy figures are computed from; without it
                  they stay at "not yet" forever.
                */}
                <div>
                  <Label className="text-foreground">What is it? <span className="text-muted-foreground font-normal">(optional — recorded as your specialist review)</span></Label>
                  <div className="grid grid-cols-3 gap-2 mt-2">
                    {([
                      ['malignant', 'Malignant', 'bg-red-900/50 text-red-200 border-red-700'],
                      ['benign', 'Benign', 'bg-emerald-900/50 text-emerald-200 border-emerald-700'],
                      ['indeterminate', 'Indeterminate', 'bg-amber-900/50 text-amber-200 border-amber-700'],
                    ] as const).map(([value, label, tone]) => (
                      <button
                        key={value}
                        type="button"
                        aria-pressed={reportOutcome === value}
                        onClick={() => setReportOutcome(reportOutcome === value ? '' : value)}
                        className={`rounded border px-3 py-2 text-sm transition-colors ${
                          reportOutcome === value
                            ? tone
                            : 'border-border bg-card text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {label}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1.5">
                    Append-only. A biopsy or pathology result recorded later outranks this and does
                    not replace it. Leave blank if you are not making a call.
                  </p>
                </div>
              </div>

              <div className="flex justify-end space-x-2 pt-4 border-t border-border">
                <Button
                  variant="outline"
                  onClick={() => { setSelectedScan(null); setReportOutcome(''); }}
                  className="border-border text-muted-foreground"
                >
                  Cancel
                </Button>
                <Button
                  onClick={() => {
                    if (findings && reportText) {
                      submitReportMutation.mutate({
                        scanId: selectedScan.id,
                        findings,
                        recommendation: reportText,
                        ...(reportOutcome ? { outcome: reportOutcome } : {}),
                      });
                    } else {
                      toast({
                        title: "Missing Information",
                        description: "Please fill in both findings and recommendations.",
                        variant: "destructive"
                      });
                    }
                  }}
                  disabled={!findings || !reportText || submitReportMutation.isPending}
                  className=""
                >
                  {submitReportMutation.isPending ? 'Submitting...' : 'Submit Report'}
                </Button>
              </div>
            </div>
          )}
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