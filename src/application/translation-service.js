import { CHUNK_SIZE, FIRST_CHUNK_SIZE, SLOW_REQUEST_MS, REFERENCE_MAX_LINES } from '../domain/constants.js';
import { DEFAULT_TARGET_CODE } from '../domain/languages.js';
import { buildBatchSystemPrompt, buildBatchUserText } from '../domain/prompt-builder.js';
import { parseBatchResponse } from '../domain/response-parser.js';
import { lectureCacheKey } from '../domain/cache-key.js';
import { isAlreadyTargetLanguage } from '../domain/language-detect.js';
import { ERROR_CODES, isFatalCode, toApiError } from '../domain/api-error.js';

const MAX_SPLIT_DEPTH = 2;

export class TranslationService {
  constructor({ l1Cache, l2Cache, callApi, getProviderConfig, getSettings, logError = () => {}, interChunkDelayMs = 1000, now = Date.now }) {
    this.l1Cache = l1Cache;
    this.l2Cache = l2Cache;
    this.callApi = callApi;
    this.getProviderConfig = getProviderConfig;
    this.getSettings = getSettings;
    this.logError = logError;
    this.cloudRetryDelayMs = interChunkDelayMs;
    this.now = now;
    this.inFlight = new Map();
  }

  async translateBatch({ texts, targetCode, sourceCode, course, lecture, section, script, force = false }, onPartial) {
    try {
      const { enabled } = await this.getSettings();
      if (enabled === false) return { error: { code: 'DISABLED' } };

      const { provider, apiKey, model } = await this.getProviderConfig();
      if (!apiKey) return { error: { code: 'NO_API_KEY' } };

      const target = targetCode || DEFAULT_TARGET_CODE;
      const context = { course: course || '', lecture: lecture || '', section: section || '' };
      const lKey = lectureCacheKey(target, context.course, context.section, context.lecture);

      let lectureTranslations = this.l1Cache.get(lKey);
      if (!lectureTranslations) {
        const l2Val = await this.l2Cache.l2Get(lKey);
        if (l2Val) {
          lectureTranslations = l2Val;
          this.l1Cache.set(lKey, lectureTranslations);
        } else {
          lectureTranslations = {};
        }
      }

      const results = new Array(texts.length).fill(null);
      const uncachedIndices = [];
      let skippedCount = 0;

      for (let i = 0; i < texts.length; i++) {
        if (isAlreadyTargetLanguage(texts[i], target, sourceCode)) {
          results[i] = { skipped: true };
          skippedCount++;
          continue;
        }
        const cached = force ? null : lectureTranslations[texts[i]];
        if (cached) {
          results[i] = { translation: cached, cached: true };
        } else {
          uncachedIndices.push(i);
        }
      }

      if (skippedCount > 0) {
        console.log(`[UdemyTranslator] ${skippedCount}/${texts.length} lines already in ${target} — skipped`);
      }

      if (uncachedIndices.length === 0) return { results };

      if (onPartial) {
        const cachedEntries = {};
        texts.forEach((t, i) => { if (results[i]?.cached) cachedEntries[t] = results[i].translation; });
        if (Object.keys(cachedEntries).length > 0) {
          try { onPartial(cachedEntries); } catch (_) { }
        }
      }

      const uniqueTexts = [...new Set(uncachedIndices.map(i => texts[i]))];
      const systemPrompt = buildBatchSystemPrompt(target, context, script);
      const flightKey = t => `${lKey}\n${t}`;
      const waiting = force ? [] : uniqueTexts.filter(t => this.inFlight.has(flightKey(t)));
      const toTranslate = force ? uniqueTexts : uniqueTexts.filter(t => !this.inFlight.has(flightKey(t)));
      const deferreds = new Map();
      if (!force) {
        for (const t of toTranslate) {
          let resolve;
          const promise = new Promise(r => { resolve = r; });
          deferreds.set(t, resolve);
          this.inFlight.set(flightKey(t), promise);
        }
      }
      const settle = (t, result) => {
        const resolve = deferreds.get(t);
        if (!resolve) return;
        deferreds.delete(t);
        if (this.inFlight.get(flightKey(t))) this.inFlight.delete(flightKey(t));
        resolve(result);
      };

      const references = new Map(force ? [] : Object.entries(lectureTranslations));
      const job = {
        systemPrompt,
        references,
        provider, apiKey, model, context,
        persist: async (entries) => {
          let latest = null;
          try {
            latest = this.l1Cache.get(lKey);
            if (!latest) {
              const fromL2 = (await this.l2Cache.l2Get(lKey)) || {};
              latest = this.l1Cache.get(lKey) || fromL2;
            }
            Object.assign(latest, entries);
            this.l1Cache.set(lKey, latest);
          } catch (err) {
            console.warn('[UdemyTranslator] cache persist failed:', err?.message || err);
          }
          for (const [t, tr] of Object.entries(entries)) {
            references.set(t, tr);
            settle(t, { translation: tr });
          }
          try { onPartial?.(entries); } catch (_) { }
          try {
            if (latest) await this.l2Cache.l2Set(lKey, latest);
          } catch (err) {
            console.warn('[UdemyTranslator] cache persist failed:', err?.message || err);
          }
        },
      };
      let waitedBatch = null;
      const waited = Promise.all(waiting.map(t => this.inFlight.get(flightKey(t)).then(r => {
        if (r.translation) {
          if (!waitedBatch) {
            waitedBatch = {};
            queueMicrotask(() => {
              const batch = waitedBatch;
              waitedBatch = null;
              try { onPartial?.(batch); } catch (_) { }
            });
          }
          waitedBatch[t] = r.translation;
        }
        return [t, r];
      })));
      let chunked;
      try {
        chunked = toTranslate.length > 0
          ? await this._translateChunked(toTranslate, job)
          : { translations: {}, failures: new Map(), error: null };
      } finally {
        for (const t of [...deferreds.keys()]) {
          const code = chunked?.failures.get(t) || ERROR_CODES.UNKNOWN;
          const retryAfterMs = chunked?.error?.code === code ? chunked.error.retryAfterMs : undefined;
          settle(t, { code, retryAfterMs });
        }
      }
      const { translations, failures } = chunked;
      let { error } = chunked;
      for (const [t, r] of await waited) {
        if (r.translation) translations[t] = r.translation;
        else {
          failures.set(t, r.code || ERROR_CODES.UNKNOWN);
          if (!error) error = { code: r.code || ERROR_CODES.UNKNOWN, retryAfterMs: r.retryAfterMs };
        }
      }

      for (const i of uncachedIndices) {
        const translation = translations[texts[i]];
        if (translation) {
          results[i] = { translation, cached: false };
          continue;
        }
        const code = failures.get(texts[i]) || ERROR_CODES.PARSE_ERROR;
        const previous = lectureTranslations[texts[i]];
        results[i] = previous ? { translation: previous, cached: true, error: code } : { error: code };
      }

      return error ? { results, error } : { results };
    } catch (err) {
      const e = toApiError(err);
      return { error: { code: e.code, message: e.detail || e.message } };
    }
  }

  async clearLectureCache({ lang, course, lecture, section }) {
    const target = lang;
    const context = { course: course || '', lecture: lecture || '', section: section || '' };
    const lKey = lectureCacheKey(target, context.course, context.section, context.lecture);

    this.l1Cache.delete(lKey);
    await this.l2Cache.l2Delete(lKey);
  }

  async _translateChunked(uniqueTexts, job) {
    const translations = {};
    const failures = new Map();
    let firstError = null;
    let stopped = false;

    const chunks = [uniqueTexts.slice(0, FIRST_CHUNK_SIZE)];
    for (let start = FIRST_CHUNK_SIZE; start < uniqueTexts.length; start += CHUNK_SIZE) {
      chunks.push(uniqueTexts.slice(start, start + CHUNK_SIZE));
    }

    const fail = (texts, apiErr) => {
      for (const t of texts) if (!translations[t]) failures.set(t, apiErr.code);
      if (!firstError || (isFatalCode(apiErr.code) && !isFatalCode(firstError.code))) {
        firstError = { code: apiErr.code, retryAfterMs: apiErr.retryAfterMs, message: apiErr.detail };
      }
      if (isFatalCode(apiErr.code)) stopped = true;
    };

    const translateChunk = async (chunk, depth = 0) => {
      if (stopped) {
        for (const t of chunk) failures.set(t, firstError?.code || ERROR_CODES.UNKNOWN);
        return;
      }
      const chunkResult = {};
      const commit = async () => {
        const fresh = Object.fromEntries(Object.entries(chunkResult).filter(([t]) => !(t in translations)));
        Object.assign(translations, fresh);
        if (Object.keys(fresh).length > 0) await job.persist(fresh);
      };
      try {
        let failed = await this._translateAndParse(chunk, job, chunkResult);
        if (failed.length > 0) {
          await commit();
          console.log(`[UdemyTranslator:${job.provider}] Retrying ${failed.length} failed texts`);
          if (job.provider !== 'claude-code' && this.cloudRetryDelayMs > 0) {
            await new Promise(r => setTimeout(r, this.cloudRetryDelayMs));
          }
          failed = await this._translateAndParse(failed, job, chunkResult);
          if (failed.length > 0) {
            console.warn(`[UdemyTranslator:${job.provider}] ${failed.length} texts failed after retry`);
            for (const t of failed) failures.set(t, ERROR_CODES.PARSE_ERROR);
            this._log(job, { level: 'warn', code: ERROR_CODES.PARSE_ERROR, lines: chunk.length, failed: failed.length });
          }
        }
      } catch (raw) {
        const err = toApiError(raw);
        await commit();
        const splittable = err.code === ERROR_CODES.MAX_TOKENS || err.code === ERROR_CODES.BLOCKED;
        const rest = chunk.filter(t => !chunkResult[t]);
        if (splittable && rest.length > 1 && depth < MAX_SPLIT_DEPTH) {
          const mid = Math.ceil(rest.length / 2);
          await translateChunk(rest.slice(0, mid), depth + 1);
          await translateChunk(rest.slice(mid), depth + 1);
          return;
        }
        fail(rest, err);
        if (!err.local) {
          this._log(job, {
            level: 'error', code: err.code, status: err.status, lines: rest.length,
            retryAfterMs: err.retryAfterMs, durationMs: err.durationMs, message: err.detail,
          });
        }
        return;
      }
      await commit();
    };

    if (job.provider === 'claude-code') {
      await translateChunk(chunks[0]);
      await Promise.all(chunks.slice(1).map(c => translateChunk(c)));
    } else {
      for (const chunk of chunks) await translateChunk(chunk);
    }

    return { translations, failures, error: firstError };
  }

  async _call(job, userText, maxTokens, lineCount) {
    let startedAt = this.now();
    const retries = [];
    try {
      const text = await this.callApi(job.systemPrompt, userText, job.provider, job.apiKey, job.model, maxTokens, {
        onStart: () => { startedAt = this.now(); },
        onRetry: (code, waitMs) => retries.push({ code, waitMs }),
      });
      const durationMs = this.now() - startedAt;
      const slowMs = retries.length > 0 ? SLOW_REQUEST_MS
        : job.provider === 'claude-code' ? Math.max(60_000, lineCount * 2000) : Math.max(SLOW_REQUEST_MS * 2, lineCount * 1000);
      if (durationMs >= slowMs) {
        const waitMs = retries.reduce((s, r) => s + r.waitMs, 0);
        const reasons = [...new Set(retries.map(r => r.code))].join(', ');
        this._log(job, {
          level: 'warn', code: 'SLOW', lines: lineCount, durationMs, waitMs,
          message: retries.length ? `retried ${retries.length}x (${reasons})` : '',
        });
      }
      return text;
    } catch (raw) {
      const err = toApiError(raw);
      err.durationMs = this.now() - startedAt;
      throw err;
    }
  }

  _log(job, entry) {
    try {
      this.logError({
        provider: job.provider,
        model: job.model,
        course: job.context.course,
        section: job.context.section,
        lecture: job.context.lecture,
        ...entry,
      });
    } catch (_) { }
  }

  _pickReferences(job, texts) {
    if (!job.references?.size) return [];
    const skip = new Set(texts);
    const picked = [];
    const entries = [...job.references];
    for (let i = entries.length - 1; i >= 0 && picked.length < REFERENCE_MAX_LINES; i--) {
      if (!skip.has(entries[i][0])) picked.push(entries[i]);
    }
    return picked.reverse();
  }

  async _translateAndParse(texts, job, out) {
    const { provider } = job;
    const maxTokens = Math.max(4096, texts.length * 400);
    const userText = buildBatchUserText(texts, this._pickReferences(job, texts));
    const responseText = await this._call(job, userText, maxTokens, texts.length);
    console.log(`[UdemyTranslator:${provider}] Raw response:\n${responseText}`);
    const parsed = parseBatchResponse(responseText, texts.length);
    console.log(`[UdemyTranslator:${provider}] Parsed ${parsed.size}/${texts.length} lines`);

    if (provider !== 'claude-code') {
      const rawLineCount = responseText.split('\n').filter(l => l.trim()).length;
      if (rawLineCount > texts.length) {
        console.warn(`[UdemyTranslator:${provider}] Response has ${rawLineCount} lines for ${texts.length} inputs — likely shifted, rejecting all`);
        return [...texts];
      }
    }

    const suspectNums = new Set();
    if (provider !== 'claude-code') {
      const translationToNum = new Map();
      for (let j = 0; j < texts.length; j++) {
        const translation = parsed.get(j + 1);
        if (!translation) continue;
        const prevNum = translationToNum.get(translation);
        if (prevNum !== undefined && texts[prevNum] !== texts[j]) {
          suspectNums.add(prevNum);
          suspectNums.add(j);
        }
        translationToNum.set(translation, j);
      }
      if (suspectNums.size > 0) {
        console.warn(`[UdemyTranslator:${provider}] Duplicate translations detected at indices: ${[...suspectNums].join(',')}`);
      }
    }

    const failed = [];
    for (let j = 0; j < texts.length; j++) {
      const translation = parsed.get(j + 1);
      if (translation && !suspectNums.has(j)) {
        out[texts[j]] = translation;
      } else {
        failed.push(texts[j]);
      }
    }
    return failed;
  }
}
