import { type CanActivate, type ExecutionContext, Inject, Injectable } from '@nestjs/common';
import type { AppConfig } from '../common/config/config';
import { APP_CONFIG } from '../common/config/config.module';
import { ProblemException } from '../common/http/problem';
import type { IngestRequest } from '../devices/ingest-device.guard';

const MAX_KEYS = 1_000;

/**
 * Fixed-window rate limit per device on ingest routes (Principle III, NFR-02). Use after
 * IngestDeviceGuard (needs `req.device`). Default 60 requests per 60 s
 * (INGEST_RATE_LIMIT_MAX, INGEST_RATE_LIMIT_WINDOW_S). In memory: one api instance only (R13).
 */
@Injectable()
export class IngestRateLimitGuard implements CanActivate {
  private readonly windows = new Map<string, { count: number; resetAt: number }>();
  private readonly max: number;
  private readonly windowMs: number;

  constructor(@Inject(APP_CONFIG) config: AppConfig) {
    this.max = config.ingestRateLimit.max;
    this.windowMs = config.ingestRateLimit.windowS * 1000;
  }

  canActivate(context: ExecutionContext): boolean {
    const deviceId = context.switchToHttp().getRequest<IngestRequest>().device?.id;
    if (!deviceId) throw new ProblemException(401, { code: 'invalid_device_token' });

    const now = Date.now();
    let entry = this.windows.get(deviceId);
    if (!entry || entry.resetAt <= now) {
      if (!entry && this.windows.size >= MAX_KEYS) this.prune(now);
      entry = { count: 0, resetAt: now + this.windowMs };
      this.windows.set(deviceId, entry);
    }
    entry.count += 1;
    if (entry.count > this.max) {
      const wait = Math.max(1, Math.ceil((entry.resetAt - now) / 1000));
      throw new ProblemException(429, {
        code: 'ingest_rate_limited',
        detail: 'Too many ingest requests from this device; try again later',
        headers: { 'Retry-After': String(wait) },
      });
    }
    return true;
  }

  private prune(now: number): void {
    for (const [k, v] of this.windows) if (v.resetAt <= now) this.windows.delete(k);
  }
}
