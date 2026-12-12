(() => {
  'use strict';

  // Public, credential-free access to one append-only document. See firestore.rules.
  const endpoint = 'https://firestore.googleapis.com/v1/projects/lmg-wedding-roadmap-2027/databases/(default)/documents/roadmap/shared';
  const maxBatchBytes = 16000;
  const int = (value) => ({ integerValue: String(value) });
  const str = (value) => ({ stringValue: value });
  const map = (fields) => ({ mapValue: { fields } });

  async function request(url, options = {}) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    try {
      const response = await fetch(url, { ...options, cache: 'no-store', signal: controller.signal });
      const result = await response.json();
      if (!response.ok) {
        const error = new Error('The shared roadmap could not be saved.');
        error.code = result.error?.status;
        error.status = response.status;
        throw error;
      }
      return result;
    } finally {
      clearTimeout(timer);
    }
  }

  function decode(document) {
    const revision = Number(document.fields?.revision?.integerValue);
    if (!document.updateTime || !Number.isSafeInteger(revision) || revision < 0) throw new Error('Invalid shared roadmap');
    const stored = Object.values(document.fields.batches?.mapValue?.fields || {});
    const batches = stored.map(({ mapValue }) => ({
      revision: Number(mapValue?.fields?.revision?.integerValue),
      payload: mapValue?.fields?.payload?.stringValue,
    })).sort((a, b) => a.revision - b.revision);
    return { revision, updateTime: document.updateTime, batches };
  }

  function read() {
    return request(endpoint).then(decode);
  }

  function append(snapshot, edits) {
    const payload = JSON.stringify({ version: 1, edits });
    if (new TextEncoder().encode(payload).length > maxBatchBytes) throw new Error('Too many edits in one batch.');
    const revision = snapshot.revision + 1;
    const id = `b${Array.from(crypto.getRandomValues(new Uint32Array(4)), (word) => word.toString(16).padStart(8, '0')).join('')}`;
    const query = new URLSearchParams();
    query.append('currentDocument.updateTime', snapshot.updateTime);
    for (const field of ['revision', 'lastBatch', `batches.${id}`]) query.append('updateMask.fieldPaths', field);
    const body = { fields: { revision: int(revision), lastBatch: str(id), batches: map({
      [id]: map({ revision: int(revision), payload: str(payload) }),
    }) } };
    return request(`${endpoint}?${query}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).then(decode);
  }

  window.roadmapSync = { read, append };
})();
