/**
 * Production V2 generation using the same pipeline as the synthetic CLI.
 * Only called from the trusted, authenticated Vercel worker. No S3 writes.
 */
import { S3Source } from './s3-source';
import { runReportV2 } from './pipeline';
import { geminiImageClient, imageModels } from './visuals';
import { imageKey } from './image-probe';
import { geminiTransport, REPORT_V2_DEFAULT_MODEL, type LlmCallRecord } from './llm';

export interface V2LiveResult {
  status: 'complete_pending_approval' | 'needs_review' | 'generation_failed';
  html: string | null;
  document: unknown;
  generation: unknown;
  selectedGeneration: string | null;
  timings: Record<string,number>;
  calls: LlmCallRecord[];
}
export async function runLiveReportV2(uid: string, displayName: string): Promise<V2LiveResult> {
  const apiKey = import.meta.env.GEMINI_API_KEY || process.env.GEMINI_API_KEY;
  if (!apiKey) throw new Error('GEMINI_API_KEY is not configured');
  const model = import.meta.env.REPORT_V2_MODEL || REPORT_V2_DEFAULT_MODEL;
  const calls: LlmCallRecord[] = [];
  const llm = await geminiTransport(apiKey, model, c => calls.push(c));
  const result = await runReportV2(new S3Source(uid), {
    uid, mode: 'normal', displayName, synthetic: false,
    // Explicitly enabled ONLY inside authenticated production worker, not general APIs.
    allowRealPatientData: true, llm,
      visuals: { imageClient: geminiImageClient(imageKey()?.key ?? apiKey, imageModels()) },
    // Same brand mark assets as existing A4 renderer. Photos intentionally omitted
    // for the plain reference baseline; charts remain fully rendered.
    assets: {
      wellfortLogo: '/wellfort_logo.png',
      welltectLogo: '/welltect_logo.png',
    },
  });
  return {
    status: result.generation.status,
    html: result.html,
    document: result.document,
    generation: result.generation,
    selectedGeneration: result.bundle.selectedGeneration,
    timings: result.timings,
    calls,
  };
}
