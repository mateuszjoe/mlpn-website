// A provider's full session can exceed the native keychain's per-value limit.
// Commit a new manifest only when all its chunks are durable; a failed refresh
// can then still restore the previous session. Supabase serializes auth writes.
function createSessionStorage(store, createId) {
  async function getManifest(key) {
    const value = await store.getItemAsync(key);
    return value ? JSON.parse(value) : null;
  }
  function keys(key, manifest) {
    return Array.from({ length: manifest?.count || 0 }, (_, index) => `${key}.${manifest.id}.${index}`);
  }
  async function discard(key, manifest) {
    await Promise.all(keys(key, manifest).map(part => store.deleteItemAsync(part)));
  }
  return {
    async getItem(key) {
      const current = await getManifest(key);
      if (!current) return null;
      const parts = await Promise.all(keys(key, current).map(part => store.getItemAsync(part)));
      if (parts.some(value => value === null)) throw new Error('Nie udało się odczytać sesji na tym urządzeniu.');
      return parts.join('');
    },
    async setItem(key, value) {
      const previous = await getManifest(key);
      const parts = value.match(/[\s\S]{1,450}/gu) || [];
      const next = { id: createId(), count: parts.length };
      try {
        const names = keys(key, next);
        for (let i = 0; i < parts.length; i++) await store.setItemAsync(names[i], parts[i]);
        await store.setItemAsync(key, JSON.stringify(next));
      } catch (error) {
        await discard(key, next).catch(() => {});
        throw error;
      }
      if (previous) await discard(key, previous);
    },
    async removeItem(key) {
      const current = await getManifest(key);
      await store.deleteItemAsync(key);
      if (current) await discard(key, current);
    },
  };
}

module.exports = { createSessionStorage };
