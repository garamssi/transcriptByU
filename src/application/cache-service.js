import { L2_PREFIX } from '../domain/constants.js';
import { l2ClearAll } from '../infrastructure/cache/storage-cache.js';

export class CacheService {
  constructor(l1Cache) {
    this.l1Cache = l1Cache;
  }

  async clearAll() {
    this.l1Cache.clear();
    await l2ClearAll();
  }

  async deleteItems(keys) {
    if (keys.length === 0) return;
    await chrome.storage.local.remove(keys);
    for (const key of keys) {
      this.l1Cache.delete(key.slice(L2_PREFIX.length));
    }
  }

  async getList() {
    const all = await chrome.storage.local.get(null);
    const items = [];
    for (const [key, value] of Object.entries(all)) {
      if (!key.startsWith(L2_PREFIX)) continue;
      const raw = key.slice(L2_PREFIX.length);
      const langSep = raw.indexOf('::');
      if (langSep === -1) continue;
      const lang = raw.slice(0, langSep);
      const rest = raw.slice(langSep + 2);
      const parts = rest.split('||');
      let course = '', section = '', lecture = '';
      if (parts.length >= 3) {
        course = parts[0];
        section = parts[1];
        lecture = parts.slice(2).join('||');
      } else {
        section = parts[0] || '';
        lecture = parts.slice(1).join('||');
      }
      const count = (typeof value === 'object' && value !== null) ? Object.keys(value).length : 0;

      items.push({ key, lang, course, section, lecture, count });
    }
    return { items };
  }
}
