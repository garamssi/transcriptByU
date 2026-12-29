import { escapeHtml } from '../../shared/utils.js';
import { t, getLocale } from '../../shared/i18n.js';
import { API_BLOCK_KEY, ERROR_LOG_KEY } from '../../domain/constants.js';
import { getErrorLog, markErrorLogSeen, clearErrorLog } from '../../infrastructure/chrome/error-log.js';

const PROVIDER_NAMES = { claude: 'Claude API', gemini: 'Gemini API', 'claude-code': 'Claude Code' };
const providerName = (p) => PROVIDER_NAMES[p] || p;

const ICONS = {
  error: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><line x1="15" y1="9" x2="9" y2="15"/><line x1="9" y1="9" x2="15" y2="15"/></svg>',
  warn: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/><line x1="12" y1="9" x2="12" y2="13"/><line x1="12" y1="17" x2="12.01" y2="17"/></svg>',
  slow: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><polyline points="12 6 12 12 16 14"/></svg>',
  lock: '<svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="11" width="18" height="11" rx="2"/><path d="M7 11V7a5 5 0 0 1 10 0v4"/></svg>',
  ok: '<svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"><path d="M22 11.1V12a10 10 0 1 1-5.9-9.1"/><polyline points="22 4 12 14 9 11"/></svg>',
};

const kindOf = (e) => (e.code === 'SLOW' ? 'slow' : e.level === 'warn' ? 'warn' : 'error');

const attr = (s) => escapeHtml(s).replace(/"/g, '&quot;');

const seconds = (ms) => (ms / 1000).toFixed(ms < 10_000 ? 1 : 0);

function logText(kind, e) {
  const keys = [e.provider === 'claude-code' && `log.claudeCode.${kind}.${e.code}`, `log.${kind}.${e.code}`];
  for (const key of keys.filter(Boolean)) {
    const v = t(key);
    if (v !== key) return v;
  }
  return null;
}

function relativeTime(ts) {
  const diffSec = Math.round((ts - Date.now()) / 1000);
  const rtf = new Intl.RelativeTimeFormat(getLocale(), { numeric: 'auto' });
  const abs = Math.abs(diffSec);
  if (abs < 60) return rtf.format(diffSec, 'second');
  if (abs < 3600) return rtf.format(Math.round(diffSec / 60), 'minute');
  if (abs < 86400) return rtf.format(Math.round(diffSec / 3600), 'hour');
  return rtf.format(Math.round(diffSec / 86400), 'day');
}

function absoluteTime(ts) {
  return new Date(ts).toLocaleString(getLocale(), { dateStyle: 'medium', timeStyle: 'medium' });
}

export function formatResumeTime(ts) {
  const d = new Date(ts);
  const sameDay = d.toDateString() === new Date().toDateString();
  return d.toLocaleString(getLocale(), sameDay
    ? { hour: '2-digit', minute: '2-digit' }
    : { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

export async function getActiveBlocks() {
  try {
    const s = await chrome.storage.session.get(API_BLOCK_KEY);
    const now = Date.now();
    return Object.entries(s[API_BLOCK_KEY] || {})
      .filter(([, v]) => v?.until > now)
      .map(([key, v]) => {
        const sep = key.indexOf(':');
        return { provider: key.slice(0, sep), model: key.slice(sep + 1), until: v.until };
      });
  } catch {
    return [];
  }
}

export function initErrorLogDialog({
  openBtn, overlay, closeBtn, list, badge, banner, summary, count, copyBtn, copyText, clearBtn,
}) {
  let entries = [];
  let seenAt = 0;
  let badgeSeq = 0;
  let loadSeq = 0;
  let isOpen = false;

  refreshBadge();

  chrome.storage.onChanged.addListener((changes, area) => {
    if (area === 'local' && changes[ERROR_LOG_KEY]) {
      if (isOpen) scheduleLoad();
      else refreshBadge();
    }
  });

  async function refreshBadge() {
    const seq = ++badgeSeq;
    const log = await getErrorLog();
    if (seq !== badgeSeq) return;
    const unread = log.entries.filter(e => e.ts > log.seenAt && kindOf(e) === 'error').length;
    badge.textContent = unread > 0 ? String(unread) : '';
    openBtn.classList.toggle('has-errors', unread > 0);
  }

  const LOAD_DEBOUNCE_MS = 150;
  const LOAD_MAX_WAIT_MS = 600;
  let loadTimer = null;
  let firstPendingAt = 0;
  function scheduleLoad() {
    const now = Date.now();
    if (!loadTimer) firstPendingAt = now;
    clearTimeout(loadTimer);
    const delay = Math.min(LOAD_DEBOUNCE_MS, Math.max(0, firstPendingAt + LOAD_MAX_WAIT_MS - now));
    loadTimer = setTimeout(() => {
      loadTimer = null;
      load(false);
    }, delay);
  }

  function cancelPendingLoads() {
    clearTimeout(loadTimer);
    loadTimer = null;
    loadSeq++;
  }

  let timeTimer = null;

  async function open() {
    isOpen = true;
    overlay.classList.add('open');
    await load(true);
    await markErrorLogSeen();
    badge.textContent = '';
    openBtn.classList.remove('has-errors');
    clearInterval(timeTimer);
    timeTimer = setInterval(refreshTimes, 30_000);
  }

  function close() {
    isOpen = false;
    overlay.classList.remove('open');
    cancelPendingLoads();
    clearInterval(timeTimer);
    markErrorLogSeen().catch(() => {});
  }

  async function load(initial) {
    const seq = ++loadSeq;
    const [log, blocks] = await Promise.all([getErrorLog(), getActiveBlocks()]);
    if (seq !== loadSeq) return;
    entries = log.entries;
    if (initial) seenAt = log.seenAt;
    renderBanner(blocks);
    render(initial);
  }

  const lastHtml = new WeakMap();
  function setHtml(el, html) {
    if (lastHtml.get(el) !== html) {
      el.innerHTML = html;
      lastHtml.set(el, html);
    }
  }

  function renderBanner(blocks) {
    banner.hidden = blocks.length === 0;
    setHtml(banner, blocks.map(b => `${ICONS.lock}<span>${escapeHtml(t('log.blockedBanner', {
      provider: `${providerName(b.provider)} · ${b.model}`,
      time: formatResumeTime(b.until),
    }))}</span>`).join(''));
  }

  const cards = new Map();

  function render(initial) {
    const errors = entries.filter(e => kindOf(e) === 'error').length;
    const warns = entries.length - errors;
    count.textContent = t('log.count', { total: entries.length });
    copyBtn.disabled = entries.length === 0;
    clearBtn.disabled = entries.length === 0;

    setHtml(summary, entries.length === 0 ? '' : [
      errors ? `<span class="log-sum-chip is-error"><i></i>${escapeHtml(t('log.summaryErrors', { count: errors }))}</span>` : '',
      warns ? `<span class="log-sum-chip is-warn"><i></i>${escapeHtml(t('log.summaryWarns', { count: warns }))}</span>` : '',
    ].join(''));

    if (entries.length === 0) {
      cards.clear();
      setHtml(list, `<div class="cache-empty log-empty">${ICONS.ok}<span>${escapeHtml(t('log.empty'))}</span><small>${escapeHtml(t('log.emptySub'))}</small></div>`);
      return;
    }
    if (lastHtml.get(list) || cards.size === 0) {
      list.innerHTML = '';
      lastHtml.delete(list);
    }

    const listTop = () => list.getBoundingClientRect().top;
    const unchanged = new Set(entries
      .filter(e => cards.get(e.id)?.version === `${e.ts}|${e.count || 1}|${e.ts > seenAt}`)
      .map(e => cards.get(e.id).el));
    const anchor = !initial && list.scrollTop > 0
      ? [...list.children].find(el => unchanged.has(el) && el.getBoundingClientRect().bottom > listTop())
      : null;
    const anchorOffset = anchor ? anchor.getBoundingClientRect().top - listTop() : 0;

    const alive = new Set(entries.map(e => e.id));
    for (const [id, c] of cards) {
      if (!alive.has(id)) {
        c.el.remove();
        cards.delete(id);
      }
    }

    let prev = null;
    entries.forEach((e, i) => {
      const version = `${e.ts}|${e.count || 1}|${e.ts > seenAt}`;
      let c = cards.get(e.id);
      if (!c) {
        const el = document.createElement('article');
        el.addEventListener('animationend', () => el.classList.remove('is-entering'), { once: true });
        el.classList.add('is-entering');
        el.style.animationDelay = initial ? `${Math.min(i, 9) * 30}ms` : '0ms';
        fillCard(el, e);
        c = { el, version };
        cards.set(e.id, c);
      } else if (c.version !== version) {
        fillCard(c.el, e);
        c.version = version;
      }
      const ref = prev ? prev.nextSibling : list.firstChild;
      if (c.el !== ref) list.insertBefore(c.el, ref);
      prev = c.el;
    });

    if (initial) list.scrollTop = 0;
    else if (anchor && anchor.isConnected) {
      list.scrollTop += anchor.getBoundingClientRect().top - listTop() - anchorOffset;
    }
  }

  function fillCard(el, e) {
    const kind = kindOf(e);
    const isNew = e.ts > seenAt;
    const wasOpen = el.querySelector('details')?.open;
    const entering = el.classList.contains('is-entering');
    el.className = `log-card is-${kind}${isNew ? ' is-new' : ''}${entering ? ' is-entering' : ''}`;
    el.innerHTML = cardInner(e, kind, isNew);
    if (wasOpen) {
      const d = el.querySelector('details');
      if (d) d.open = true;
    }
  }

  function cardInner(e, kind, isNew) {
    const lecture = [e.section, e.lecture].filter(Boolean).join(' › ') || t('log.noLecture');

    const chips = [`<span class="log-chip log-chip--code">${escapeHtml(e.code)}</span>`];
    if (e.count > 1) chips.push(`<span class="log-chip log-chip--count">${escapeHtml(t('log.repeated', { count: e.count }))}</span>`);
    if (e.model) chips.push(`<span class="log-chip">${escapeHtml(e.model)}</span>`);
    if (e.failed && e.lines) chips.push(`<span class="log-chip">${escapeHtml(t('log.failedLines', { failed: e.failed, lines: e.lines }))}</span>`);
    else if (e.lines) chips.push(`<span class="log-chip">${escapeHtml(t('log.lines', { count: e.lines }))}</span>`);
    if (e.status) chips.push(`<span class="log-chip">HTTP ${escapeHtml(String(e.status))}</span>`);
    if (e.durationMs) chips.push(`<span class="log-chip">${escapeHtml(t('log.took', { sec: seconds(e.durationMs) }))}</span>`);
    if (e.waitMs) chips.push(`<span class="log-chip">${escapeHtml(t('log.waited', { sec: seconds(e.waitMs) }))}</span>`);
    if (e.retryAfterMs && e.code === 'RATE_LIMIT') {
      chips.push(`<span class="log-chip">${escapeHtml(t('log.retryAfter', { sec: Math.ceil(e.retryAfterMs / 1000) }))}</span>`);
    }

    const hint = logText('hint', e);
    const detail = e.message
      ? `<details class="log-card-detail"><summary>${escapeHtml(t('log.detail'))}</summary><pre>${escapeHtml(e.message)}</pre></details>`
      : '';

    return `
        <div class="log-card-ic">${ICONS[kind]}</div>
        <div class="log-card-main">
          <div class="log-card-top">
            <span class="log-card-title">${isNew ? '<span class="log-new-dot"></span>' : ''}${escapeHtml(`${e.provider ? `${providerName(e.provider)} · ` : ''}${logText('code', e) || e.code}`)}</span>
            <time class="log-card-time" data-ts="${e.ts}" title="${attr(e.count > 1 && e.firstTs ? `${absoluteTime(e.firstTs)} ~ ${absoluteTime(e.ts)}` : absoluteTime(e.ts))}">${escapeHtml(relativeTime(e.ts))}</time>
          </div>
          <div class="log-card-lecture" title="${attr(lecture)}">${escapeHtml(lecture)}</div>
          <div class="log-card-meta">${chips.join('')}</div>
          ${hint ? `<p class="log-card-hint">${escapeHtml(hint)}</p>` : ''}
          ${detail}
        </div>`;
  }

  function refreshTimes() {
    list.querySelectorAll('time[data-ts]').forEach(el => {
      const text = relativeTime(Number(el.dataset.ts));
      if (el.textContent !== text) el.textContent = text;
    });
  }

  function toPlainText() {
    return entries.map(e => {
      const head = `[${new Date(e.ts).toISOString()}] ${e.level?.toUpperCase() || 'ERROR'} ${e.code}${e.provider ? ` (${providerName(e.provider)})` : ''}`;
      const fields = [
        e.provider && `provider=${e.provider}`,
        e.model && `model=${e.model}`,
        e.status && `status=${e.status}`,
        e.lines && `lines=${e.lines}`,
        e.failed && `failed=${e.failed}`,
        e.durationMs && `duration=${e.durationMs}ms`,
        e.waitMs && `wait=${e.waitMs}ms`,
        e.retryAfterMs && `retryAfter=${e.retryAfterMs}ms`,
        e.count > 1 && `repeated=${e.count}`,
        e.count > 1 && e.firstTs && `first=${new Date(e.firstTs).toISOString()}`,
      ].filter(Boolean).join(' ');
      const lecture = [e.course, e.section, e.lecture].filter(Boolean).join(' › ');
      return [head, fields, lecture && `lecture: ${lecture}`, e.message && `message: ${e.message}`]
        .filter(Boolean).join('\n  ');
    }).join('\n\n');
  }

  openBtn.addEventListener('click', open);
  closeBtn.addEventListener('click', close);
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) close();
  });

  copyBtn.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(toPlainText());
      copyText.textContent = t('log.copied');
      copyBtn.classList.add('is-done');
      setTimeout(() => {
        copyText.textContent = t('log.copy');
        copyBtn.classList.remove('is-done');
      }, 1500);
    } catch (err) {
      console.warn('[UdemyTranslator] copy failed:', err?.message || err);
    }
  });

  clearBtn.addEventListener('click', async () => {
    cancelPendingLoads();
    await clearErrorLog();
    entries = [];
    render();
  });
}
