(function() {
  console.log('[UdemyTranslator:VTT-Interceptor] loaded');

  const TARGET_ORIGIN = window.location.origin;

  const MAX_BUFFER = 20;
  const captured = [];

  function broadcast(vttText, url) {
    if (captured.some(m => m.url === url)) return;
    captured.push({ vttText, url });
    if (captured.length > MAX_BUFFER) captured.shift();
    window.postMessage({ type: 'UDEMY_VTT_CAPTURED', vttText, url }, TARGET_ORIGIN);
  }

  window.addEventListener('message', (event) => {
    if (event.source !== window) return;
    if (event.data?.type !== 'UDEMY_VTT_BRIDGE_READY') return;
    if (captured.length === 0) return;
    console.log(`[UdemyTranslator:VTT-Interceptor] bridge ready — replaying ${captured.length} buffered VTT(s)`);
    for (const m of captured) {
      window.postMessage({ type: 'UDEMY_VTT_CAPTURED', vttText: m.vttText, url: m.url }, TARGET_ORIGIN);
    }
  });

  function isVttUrl(url) {
    return typeof url === 'string'
      && /\.vtt(\?|$)/i.test(url)
      && /udemycdn\.com/i.test(url)
      && !/sprite/i.test(url);
  }

  const originalFetch = window.fetch;
  window.fetch = async function(...args) {
    const response = await originalFetch.apply(this, args);
    try {
      const url = (typeof args[0] === 'string') ? args[0] : args[0]?.url;
      if (isVttUrl(url)) {
        console.log('[UdemyTranslator:VTT-Interceptor] detected VTT fetch:', url.substring(0, 80));
        response.clone().text().then(vttText => broadcast(vttText, url)).catch(() => {});
      }
    } catch (_) {}
    return response;
  };

  const XHROpen = XMLHttpRequest.prototype.open;
  const XHRSend = XMLHttpRequest.prototype.send;

  XMLHttpRequest.prototype.open = function(method, url, ...rest) {
    this._vttUrl = isVttUrl(url) ? url : null;
    return XHROpen.call(this, method, url, ...rest);
  };

  XMLHttpRequest.prototype.send = function(...args) {
    if (this._vttUrl) {
      const url = this._vttUrl;
      this.addEventListener('load', function() {
        if (this.status === 200 && this.responseText) {
          console.log('[UdemyTranslator:VTT-Interceptor] detected VTT XHR:', url.substring(0, 80));
          broadcast(this.responseText, url);
        }
      });
    }
    return XHRSend.apply(this, args);
  };
})();
