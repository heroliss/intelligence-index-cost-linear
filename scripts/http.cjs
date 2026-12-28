const MAX_RESPONSE_BYTES = 16 * 1024 * 1024;

// At most three attempts, only for temporary failures. Never retry a 401/403.
async function getBuffer(url, { fetchImpl = fetch, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let retryDelay = (attempt + 1) * 1500;
    try {
      const response = await fetchImpl(url, {
        headers: { 'user-agent': 'intelligence-index-chart-updater/2.0 (+https://github.com/heroliss/intelligence-index-cost-linear)' },
        signal: AbortSignal.timeout(20000)
      });
      if (!response.ok) {
        const error = new Error(`${response.status} ${response.statusText}: ${url}`);
        error.retryable = response.status === 408 || response.status === 429 || response.status >= 500;
        const retryAfter = response.headers.get('retry-after');
        if (retryAfter) {
          const seconds = Number(retryAfter);
          retryDelay = Number.isFinite(seconds) ? seconds * 1000 : Date.parse(retryAfter) - Date.now();
          if (!Number.isFinite(retryDelay) || retryDelay > 30000) error.retryable = false;
          retryDelay = Math.max(1500, retryDelay);
        }
        await response.body?.cancel();
        throw error;
      }
      if (Number(response.headers.get('content-length')) > MAX_RESPONSE_BYTES) {
        await response.body?.cancel();
        throw Object.assign(new Error(`Response too large: ${url}`), { retryable: false });
      }
      const reader = response.body.getReader();
      const chunks = [];
      let length = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        length += value.length;
        if (length > MAX_RESPONSE_BYTES) {
          await reader.cancel();
          throw Object.assign(new Error(`Response too large: ${url}`), { retryable: false });
        }
        chunks.push(Buffer.from(value));
      }
      return Buffer.concat(chunks);
    } catch (error) {
      if (attempt === 2 || error.retryable === false) throw error;
      console.warn(`Temporary fetch failure; retry ${attempt + 1}/2: ${error.message}`);
      await sleep(retryDelay);
    }
  }
}

module.exports = { getBuffer };
