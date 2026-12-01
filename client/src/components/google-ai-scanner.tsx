import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Progress } from '@/components/ui/progress';
import { Badge } from '@/components/ui/badge';
import { Separator } from '@/components/ui/separator';
import { Upload, Brain, AlertTriangle, CheckCircle, FileImage, Zap, X } from 'lucide-react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
// import { apiRequest } from '@/lib/queryClient';
import { useToast } from '@/hooks/use-toast';
import { submitScan, describeRejection, describeNotAnalysed } from '@/lib/submit-scan';
import MedicalImageViewer from './medical-image-viewer';
import { AnalysisResultsDisplay } from './AnalysisResultsDisplay';
import { AiResultSummary, type ResultDetail } from './ai-result-summary';

/**
 * The response shape /api/scans/analyze actually returns.
 *
 * This interface used to declare four more fields: `metastasisDetected`,
 * `metastasisStage` ('early' | 'intermediate' | 'advanced' | 'none'), a
 * `bloodMarkersAnalysis` object of tumour markers and suggested blood tests, and
 * a `cancerType` union covering breast, prostate and cervical.
 *
 * The server returns none of them, and could not: the pipeline runs a binary
 * image classifier per modality, and only skin and lung have one. Staging a
 * metastasis, reading a tumour marker panel and classifying a cervical or
 * prostate lesion are four separate capabilities that do not exist here.
 *
 * A type that describes a richer response than the server sends is not
 * harmless. It is the shape the next person writing UI will render against, and
 * every optional field reads as "sometimes present" rather than "never".
 */
interface AnalysisResult {
  scan: {
    id: number;
    scanType: string;
    result: string;
    aiConfidence: string;
    notes: string;
    createdAt: string;
  };
  analysis: {
    hasCancer: boolean;
    confidence: number;
    triageLevel: 'low' | 'medium' | 'high';
    findings: string[];
    recommendations: string[];
    /** Only the modalities with a trained classifier. */
    cancerType?: 'lung' | 'skin' | 'unknown';
    /** The structured record — the numbers the result is made of. */
    detail?: ResultDetail | null;
  };
}

export default function GoogleAIScannerFixed() {
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [scanType, setScanType] = useState<string>('');

  /**
   * What the server will actually analyse.
   *
   * Read from the registry rather than written into this file, so the options
   * and the resolver cannot drift apart again.
   */
  const { data: modelCards, isLoading: modelsLoading } = useQuery<{
    models: Array<{ scanType: string; enabled: boolean }>;
  }>({
    queryKey: ['/api/models/cards'],
    queryFn: async () => (await fetch('/api/models/cards')).json(),
  });

  const availableScanTypes = (modelCards?.models ?? []).filter((m) => m.enabled);

  /** What each registry key accepts, for the option label. */
  const ACCEPTS: Record<string, string> = {
    lung: 'Chest X-ray or CT',
    skin: 'Dermoscopy or clinical photograph',
  };
  const [analysisResult, setAnalysisResult] = useState<AnalysisResult | null>(null);
  /**
   * A patient's upload, acknowledged. The server withholds the model's result
   * from patients (it is decision support for a clinician), so a patient sees
   * that the scan arrived and what happens next — never a verdict.
   */
  const [received, setReceived] = useState<{ id: number; message: string } | null>(null);
  const { toast } = useToast();
  const queryClient = useQueryClient();

  /**
   * The bespoke retry loop that used to live here is gone.
   *
   * It made three in-memory attempts with backoff, which is worse than what
   * submitScan does for the failure it was aimed at: a queued scan survives the
   * page being closed, three retries in a closed tab do not. It also retried
   * 5xx indiscriminately, including the 503 that means "no validated model
   * exists" — a refusal that will never succeed on attempt two, delaying the
   * honest answer by several seconds to arrive at the same place.
   */
  const analyzeImageMutation = useMutation({
    mutationFn: async ({ file, scanType }: { file: File; scanType: string }) => {
      const outcome = await submitScan({ image: file, fileName: file.name, scanType });

      if (outcome.kind === 'rejected') {
        const { title, description } = describeRejection(outcome.status, outcome.body);
        throw new Error(`${title}. ${description}`);
      }

      return outcome;
    },
    onSuccess: (outcome) => {
      // The whole response body was assigned to analysisResult unguarded, so a
      // 200 carrying no analysis populated the result panel with a shape whose
      // `analysis` field is undefined, under the heading "Analysis Complete".
      if (outcome.kind === 'queued' || outcome.kind === 'not_analysed') {
        setAnalysisResult(null);
        toast(
          outcome.kind === 'queued'
            ? {
                title: 'Saved on this device',
                description:
                  'You are offline, so nothing has been analysed yet. This scan will upload automatically when you have a connection.',
              }
            : describeNotAnalysed(outcome.body)
        );
        return;
      }

      queryClient.invalidateQueries({ queryKey: ['/api/scans'] });
      if ((outcome.body as any)?.awaitingClinicianReview) {
        setAnalysisResult(null);
        setReceived({ id: (outcome.body as any).scan?.id, message: (outcome.body as any).message });
        toast({ title: 'Scan received', description: 'A clinician will review it.' });
        return;
      }
      setAnalysisResult(outcome.body);
      toast({
        // Said "analyzed using Google's AI". The scan goes to
        // /api/scans/analyze, which runs this project's own models.
        title: "Pre-analysis ready",
        description: "Decision support for your review, not a diagnosis.",
      });
    },
    onError: (error) => {
      toast({
        title: "Analysis Failed",
        description: error instanceof Error ? error.message : "Failed to analyze image",
        variant: "destructive",
      });
    },
  });

  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>) => {
    if (e.target.files && e.target.files[0]) {
      const file = e.target.files[0];
      const allowedTypes = [
        'image/jpeg', 
        'image/jpg', 
        'image/png', 
        'image/tiff', 
        'image/tif',
        'image/webp',
        'image/avif'
      ];
      
      if (allowedTypes.includes(file.type) || file.type.startsWith('image/')) {
        setSelectedFile(file);
      } else {
        toast({
          title: "Invalid File Type",
          description: "Please select a JPEG, PNG, TIFF, WEBP, or AVIF image file",
          variant: "destructive",
        });
      }
    }
  };

  const handleAnalyze = () => {
    if (!selectedFile || !scanType) {
      toast({
        title: "Missing Information",
        description: "Please select an image and scan type",
        variant: "destructive",
      });
      return;
    }

    analyzeImageMutation.mutate({ file: selectedFile, scanType });
  };

  const resetAnalysis = () => {
    setAnalysisResult(null);
    setSelectedFile(null);
    setScanType('');
    const input = document.getElementById('file-input') as HTMLInputElement;
    if (input) input.value = '';
  };

  const getRiskColor = (risk: string) => {
    switch (risk) {
      case 'high': return 'bg-muted/60 text-red-800 border-border';
      case 'medium': return 'bg-muted/60 text-foreground border-border';
      case 'low': return 'bg-muted/60 text-foreground border-border';
      default: return 'bg-muted text-foreground border-border';
    }
  };

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2">
            <Brain className="w-6 h-6 text-blue-600" />
            Upload a scan
          </CardTitle>
          <CardDescription>
            Where a validated model exists for the image type it gives a pre-analysis for clinician review. Where none does, the scan is stored and queued for a clinician.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-6">
          {/* Simple File Upload Button */}
          <div className="border-2 border-dashed border-border rounded-lg p-8 text-center space-y-4">
            {selectedFile ? (
              <div className="space-y-4">
                <FileImage className="w-16 h-16 mx-auto text-green-600" />
                <div>
                  <p className="font-medium text-lg">{selectedFile.name}</p>
                  <p className="text-sm text-muted-foreground">
                    Size: {(selectedFile.size / 1024 / 1024).toFixed(2)} MB
                  </p>
                  <p className="text-sm text-muted-foreground">
                    Type: {selectedFile.type}
                  </p>
                </div>
                <div className="flex gap-2 justify-center">
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setSelectedFile(null);
                      const input = document.getElementById('file-input') as HTMLInputElement;
                      if (input) input.value = '';
                    }}
                  >
                    <X className="w-4 h-4 mr-2" />
                    Remove
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => document.getElementById('file-input')?.click()}
                  >
                    <Upload className="w-4 h-4 mr-2" />
                    Choose Different File
                  </Button>
                </div>
              </div>
            ) : (
              <div className="space-y-4">
                <Upload className="w-16 h-16 mx-auto text-muted-foreground" />
                <div>
                  <h3 className="text-lg font-medium">Upload Medical Image</h3>
                  <p className="text-muted-foreground">
                    Select a medical scan image for AI analysis
                  </p>
                  <p className="text-sm text-muted-foreground mt-2">
                    Supported formats: JPEG, PNG, TIFF, WEBP, AVIF • Max size: 10MB
                  </p>
                </div>
                <Button
                  onClick={() => document.getElementById('file-input')?.click()}
                  className=""
                >
                  <Upload className="w-4 h-4 mr-2" />
                  Select Medical Image
                </Button>
              </div>
            )}
            
            <input
              id="file-input"
              type="file"
              accept=".jpg,.jpeg,.png,.tiff,.tif,.webp,.avif,image/jpeg,image/jpg,image/png,image/tiff,image/tif,image/webp,image/avif"
              onChange={handleFileSelect}
              className="hidden"
            />
          </div>

          {/* Scan Type Selection */}
          <div className="space-y-3">
            <label className="text-sm font-medium">Medical Scan Type</label>
            <Select value={scanType} onValueChange={setScanType} disabled={modelsLoading}>
              <SelectTrigger>
                <SelectValue placeholder="Choose the type of medical scan" />
              </SelectTrigger>
              <SelectContent>
                {availableScanTypes.map((model) => (
                  <SelectItem key={model.scanType} value={model.scanType}>
                    <span className="capitalize">{model.scanType}</span>
                    {ACCEPTS[model.scanType] && (
                      <span className="text-muted-foreground"> — {ACCEPTS[model.scanType]}</span>
                    )}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>

            {!modelsLoading && availableScanTypes.length === 0 && (
              <p className="text-sm text-amber-600">
                No imaging model is currently being served. An upload would be queued
                for a human rather than analysed.
              </p>
            )}

            {/*
              Named, not hidden. This dropdown used to list mammography, prostate
              MRI, cervical screening, ultrasound, PET and CT — none of which has
              a classifier. Selecting one uploaded the image and then failed.
            */}
            {!modelsLoading && availableScanTypes.length > 0 && (
              <p className="text-xs text-muted-foreground">
                Only these have a trained model. Breast, prostate and cervical imaging
                are not analysed by this platform.
              </p>
            )}
          </div>

          {/* Analysis Button */}
          <div className="space-y-3">
            <Button 
              onClick={handleAnalyze}
              disabled={!selectedFile || !scanType || analyzeImageMutation.isPending}
              className="w-full"
              size="lg"
            >
              {analyzeImageMutation.isPending ? (
                <div className="flex items-center justify-center space-x-2">
                  <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin"></div>
                  <span>Analyzing with Health AI...</span>
                </div>
              ) : (
                <div className="flex items-center justify-center space-x-2">
                  <Brain className="w-5 h-5" />
                  {/* A "Professional Grade" badge sat here. This platform holds
                      no regulatory clearance and has had no clinical validation;
                      the model cards say so on every other screen. */}
                  <span>Start AI Analysis</span>
                </div>
              )}
            </Button>
            
            {/* Analysis Progress */}
            {analyzeImageMutation.isPending && (
              <div className="text-center space-y-2">
                <Progress value={65} className="w-full" />
                <p className="text-sm text-muted-foreground">
                  Analyzing medical image with advanced Health AI algorithms...
                </p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {received && (
        <Card>
          <CardContent className="flex flex-col items-start gap-3 p-6 sm:flex-row sm:items-center">
            <CheckCircle className="h-8 w-8 shrink-0 text-primary" />
            <div className="flex-1">
              <p className="font-medium text-foreground">Scan received{received.id ? ` (reference #${String(received.id).padStart(4, '0')})` : ''}</p>
              <p className="mt-1 text-sm text-muted-foreground">{received.message}</p>
            </div>
            <Button variant="outline" onClick={() => setReceived(null)}>Upload another</Button>
          </CardContent>
        </Card>
      )}

      {/* Enhanced Analysis Results */}
      {analysisResult && (
        <div className="space-y-4">
          <div className="flex justify-between items-center">
            <Button variant="outline" size="sm" onClick={resetAnalysis}>
              <X className="w-4 h-4 mr-2" />
              New Analysis
            </Button>
          </div>
          {analysisResult.analysis.detail && (
            <div className="mb-6">
              <AiResultSummary
                detail={analysisResult.analysis.detail}
                scanType={analysisResult.scan?.scanType || scanType}
                flagged={analysisResult.analysis.hasCancer}
              />
            </div>
          )}
          <AnalysisResultsDisplay 
            analysisData={{
              title: "Analysis Results",
              subtitle: "Health AI-powered medical image analysis completed",
              confidence: analysisResult.analysis.confidence,
              triageLevel: analysisResult.analysis.triageLevel,
              // A threshold decision, worded as one. These read "Abnormal
              // findings detected" / "Normal" and "<type> Cancer", which made
              // "Melanoma/Skin Cancer Cancer": a diagnosis no classifier makes.
              primaryFinding: String(analysisResult.analysis.triageLevel ?? '').toLowerCase() === 'medium'
                ? 'Indeterminate: model uncertain'
                : analysisResult.analysis.hasCancer ? 'Flagged for priority review' : 'Not flagged by the model',
              cancerType: 'Decision support for clinician review. Not a diagnosis.',
              scanType: analysisResult?.scan?.scanType || scanType || 'mri',
              analysisDate: analysisResult?.scan?.createdAt ? new Date(analysisResult.scan.createdAt).toLocaleString('en-US', {
                year: 'numeric',
                month: '2-digit', 
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
              }) : new Date().toLocaleString('en-US', {
                year: 'numeric',
                month: '2-digit', 
                day: '2-digit',
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit'
              }),
              // An absent scan id used to be replaced with a random four-digit
              // number, giving the patient an identifier that matches no record
              // and that a clinician cannot look up.
              scanId: analysisResult?.scan?.id
                ? `#${analysisResult.scan.id.toString().padStart(4, '0')}`
                : 'Not recorded',

              // Empty findings and recommendations were padded with sentences
              // that sound like results but describe nothing measured —
              // "Anatomical structures clearly identified and analyzed",
              // "Continue routine screening as recommended". An empty list
              // means the analysis produced no findings, and saying so is the
              // only accurate rendering of that.
              detailedFindings: analysisResult.analysis.findings,
              recommendations: analysisResult.analysis.recommendations,
              additionalInfo: undefined
            }}
          />
        </div>
      )}
    </div>
  );
}