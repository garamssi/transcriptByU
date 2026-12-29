import { ApiError, ERROR_CODES, toApiError } from '../domain/api-error.js';
import {
  MAX_INLINE_WAIT_MS, MIN_REQUEST_INTERVAL_MS, MAX_REQUEST_INTERVAL_MS,
} from '../domain/constants.js';

const C = ERROR_CODES;

const INLINE_RETRIES = {
  [C.RATE_LIMIT]: 2,
  [C.SERVER]: 2,
  [C.NETWORK]: 2,
  [C.TIMEOUT]: 1,
  [C.EMPTY_RESPONSE]: 1,
};
const DEFAULT_RATE_LIMIT_WAIT_MS = 10_000;
const KEEPALIVE_INTERVAL_MS = 15_000;

function localError(code, retryAfterMs, detail) {
  const err = new ApiError(code, { retryAfterMs, detail });
  err.local = true;
  return err;
}

const defaultSleep = (ms) => new Promise(r => setTimeout(r, ms));

export function createMemoryBlockStore() {
  let blocks = {};
  return {
    async get(key) { return blocks[key] || null; },
    async set(key, value) { blocks[key] = value; },
    async clear() { blocks = {}; },
  };
}

export class RequestScheduler {
  constructor({
    now = Date.now,
    sleep = defaultSleep,
    keepAlive = () => {},
    blockStore = createMemoryBlockStore(),
    minIntervalMs = MIN_REQUEST_INTERVAL_MS,
    maxIntervalMs = MAX_REQUEST_INTERVAL_MS,
    maxInlineWaitMs = MAX_INLINE_WAIT_MS,
  } = {}) {
    this.now = now;
    this.sleep = sleep;
    this.keepAlive = keepAlive;
    this.blockStore = blockStore;
    this.minIntervalMs = minIntervalMs;
    this.maxIntervalMs = maxIntervalMs;
    this.maxInlineWaitMs = maxInlineWaitMs;
    this.lanes = new Map();
    this.active = 0;
    this.keepAliveTimer = null;
  }

  async reset() {
    this.lanes.clear();
    await this.blockStore.clear();
  }

  lane(provider) {
    let lane = this.lanes.get(provider);
    if (!lane) {
      lane = { tail: Promise.resolve(), intervalMs: this.minIntervalMs, nextStartAt: 0, cooldownUntil: 0 };
      this.lanes.set(provider, lane);
    }
    return lane;
  }

  run({ provider, model }, task, hooks = {}) {
    if (provider === 'claude-code') {
      hooks.onStart?.();
      return this.tracked(() => task());
    }
    const lane = this.lane(provider);
    const result = lane.tail.then(() => this.tracked(() => this.execute(lane, `${provider}:${model}`, task, hooks)));
    lane.tail = result.catch(() => {});
    return result;
  }

  async execute(lane, blockKey, task, hooks) {
    const block = await this.blockStore.get(blockKey);
    if (block && block.until > this.now()) {
      throw localError(block.code || C.QUOTA_DAILY, block.until - this.now(), 'blocked until quota reset');
    }

    const retriesUsed = {};
    let started = false;
    for (;;) {
      const startAt = Math.max(lane.nextStartAt, lane.cooldownUntil);
      const waitMs = startAt - this.now();
      if (waitMs > this.maxInlineWaitMs) {
        throw localError(C.RATE_LIMIT, waitMs, 'cooling down after rate limit');
      }
      if (waitMs > 0) await this.sleep(waitMs);
      lane.nextStartAt = this.now() + lane.intervalMs;
      if (!started) {
        started = true;
        hooks.onStart?.();
      }

      try {
        const text = await task();
        lane.intervalMs = Math.max(this.minIntervalMs, Math.round(lane.intervalMs * 0.8));
        return text;
      } catch (raw) {
        const err = toApiError(raw);

        if (err.code === C.QUOTA_DAILY) {
          await this.blockStore.set(blockKey, { code: err.code, until: this.now() + (err.retryAfterMs || 3600_000) });
          throw err;
        }

        const limit = INLINE_RETRIES[err.code] || 0;
        const used = retriesUsed[err.code] || 0;
        let retryWaitMs;
        if (err.code === C.RATE_LIMIT) {
          lane.intervalMs = Math.min(this.maxIntervalMs, lane.intervalMs * 2);
          retryWaitMs = err.retryAfterMs ?? DEFAULT_RATE_LIMIT_WAIT_MS;
          lane.cooldownUntil = this.now() + retryWaitMs;
        } else {
          retryWaitMs = err.retryAfterMs ?? (2000 * 2 ** used + Math.floor(Math.random() * 500));
        }

        if (used >= limit || retryWaitMs > this.maxInlineWaitMs) {
          if (err.code === C.RATE_LIMIT) err.retryAfterMs = retryWaitMs;
          throw err;
        }
        retriesUsed[err.code] = used + 1;
        hooks.onRetry?.(err.code, retryWaitMs);
        if (err.code !== C.RATE_LIMIT) await this.sleep(retryWaitMs);
      }
    }
  }

  async tracked(fn) {
    this.active++;
    if (!this.keepAliveTimer) {
      this.keepAlive();
      this.keepAliveTimer = setInterval(() => this.keepAlive(), KEEPALIVE_INTERVAL_MS);
    }
    try {
      return await fn();
    } finally {
      this.active--;
      if (this.active === 0 && this.keepAliveTimer) {
        clearInterval(this.keepAliveTimer);
        this.keepAliveTimer = null;
      }
    }
  }
}
