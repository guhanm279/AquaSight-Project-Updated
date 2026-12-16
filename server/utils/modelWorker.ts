import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { createInterface } from 'node:readline';
import * as config from '../config.ts';

export interface MobileNetPrediction {
  label: 'Flood' | 'Non-Flood';
  confidence: number;
  flood_probability: number;
}

type WorkerState = 'not-started' | 'loading' | 'ready' | 'unavailable';

interface PendingPrediction {
  resolve: (prediction: MobileNetPrediction) => void;
  reject: (error: Error) => void;
  timeout: NodeJS.Timeout;
}

const MODEL_PATH = path.join(config.ROOT, 'ai_model', 'model', 'aquasight_flood_model.keras');
const WORKER_PATH = path.join(config.ROOT, 'ai_model', 'inference_worker.py');
const STARTUP_TIMEOUT_MS = 120_000;
const INFERENCE_TIMEOUT_MS = 30_000;

let state: WorkerState = 'not-started';
let unavailableReason = '';
let worker: ChildProcessWithoutNullStreams | null = null;
let startup: Promise<void> | null = null;
let nextRequestId = 0;
const pending = new Map<number, PendingPrediction>();

function isEnabled(): boolean {
  return (process.env.AQUASIGHT_BACKEND || '').trim().toLowerCase() !== 'none';
}

function failPending(error: Error): void {
  for (const [id, request] of pending) {
    clearTimeout(request.timeout);
    request.reject(error);
    pending.delete(id);
  }
}

function initializeWorker(): Promise<void> {
  if (!isEnabled()) return Promise.reject(new Error('Automatic image classification is disabled.'));
  if (state === 'ready') return Promise.resolve();
  if (state === 'unavailable') return Promise.reject(new Error(unavailableReason));
  if (startup) return startup;
  if (!existsSync(MODEL_PATH)) {
    state = 'unavailable';
    unavailableReason = 'MobileNetV2 model file is missing.';
    return Promise.reject(new Error(unavailableReason));
  }

  state = 'loading';
  startup = new Promise<void>((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      fail(new Error('MobileNetV2 worker initialization timed out.'));
    }, STARTUP_TIMEOUT_MS);

    const fail = (error: Error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      state = 'unavailable';
      unavailableReason = error.message;
      worker?.kill();
      worker = null;
      reject(error);
    };

    const python = process.env.AQUASIGHT_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
    const child = spawn(python, ['-u', WORKER_PATH], {
      cwd: config.ROOT,
      env: { ...process.env, PYTHONUNBUFFERED: '1', TF_CPP_MIN_LOG_LEVEL: '2' },
      stdio: 'pipe',
    });
    worker = child;

    child.stderr.on('data', (data: Buffer) => {
      const message = data.toString().trim();
      if (message) console.warn(`[MobileNetV2] ${message}`);
    });

    const lines = createInterface({ input: child.stdout });
    lines.on('line', (line) => {
      let payload: Record<string, unknown>;
      try {
        payload = JSON.parse(line) as Record<string, unknown>;
      } catch {
        if (!settled) fail(new Error('MobileNetV2 worker returned invalid startup output.'));
        else console.error('[MobileNetV2] Worker returned invalid output.');
        return;
      }

      if (!settled && payload.type === 'ready') {
        if (payload.ok === true) {
          settled = true;
          clearTimeout(timer);
          state = 'ready';
          resolve();
        } else {
          fail(new Error(typeof payload.error === 'string' ? payload.error : 'MobileNetV2 failed to initialize.'));
        }
        return;
      }

      const id = Number(payload.id);
      const request = pending.get(id);
      if (!request) return;
      clearTimeout(request.timeout);
      pending.delete(id);
      if (typeof payload.error === 'string') {
        request.reject(new Error(payload.error));
        return;
      }
      const probability = Number(payload.flood_probability);
      const confidence = Number(payload.confidence);
      if (
        (payload.label !== 'Flood' && payload.label !== 'Non-Flood') ||
        !Number.isFinite(probability) ||
        probability < 0 ||
        probability > 1 ||
        !Number.isFinite(confidence) ||
        confidence < 0 ||
        confidence > 1
      ) {
        request.reject(new Error('MobileNetV2 worker returned an invalid prediction.'));
        return;
      }
      request.resolve({
        label: payload.label,
        confidence,
        flood_probability: probability,
      });
    });

    child.once('error', (error) => {
      fail(new Error(`Could not start MobileNetV2 worker (${error.message}).`));
    });
    child.once('exit', (code) => {
      const error = new Error(`MobileNetV2 worker exited unexpectedly (code ${code ?? 'unknown'}).`);
      if (!settled) fail(error);
      else if (state === 'ready') {
        state = 'unavailable';
        unavailableReason = error.message;
        worker = null;
        failPending(error);
      }
    });
  });

  return startup;
}

export function warmMobileNetWorker(): Promise<void> {
  return initializeWorker();
}

export function getMobileNetWorkerStatus(): {
  ready: boolean;
  loading: boolean;
  unavailableReason: string;
} {
  return {
    ready: state === 'ready',
    loading: state === 'loading',
    unavailableReason: state === 'unavailable' ? unavailableReason : '',
  };
}

export async function classifyWithMobileNet(image: Buffer): Promise<MobileNetPrediction> {
  await initializeWorker();
  if (!worker || state !== 'ready') {
    throw new Error('MobileNetV2 worker is not ready.');
  }

  const id = ++nextRequestId;
  return new Promise<MobileNetPrediction>((resolve, reject) => {
    const timeout = setTimeout(() => {
      pending.delete(id);
      reject(new Error('MobileNetV2 inference timed out.'));
    }, INFERENCE_TIMEOUT_MS);
    pending.set(id, { resolve, reject, timeout });
    worker!.stdin.write(`${JSON.stringify({ id, image: image.toString('base64') })}\n`, (error) => {
      if (!error) return;
      const request = pending.get(id);
      if (!request) return;
      clearTimeout(request.timeout);
      pending.delete(id);
      request.reject(new Error(`Could not send image to MobileNetV2 worker (${error.message}).`));
    });
  });
}
