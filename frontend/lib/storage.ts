/** Keep shopping usable when browser storage is full, blocked, or unavailable. */
type BrowserStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function createStorage(getStorage: () => BrowserStorage) {
  const fallback = new Map<string, string | null>();
  return {
    getItem(key: string): string | null {
      if (fallback.has(key)) return fallback.get(key) ?? null;
      try {
        return getStorage().getItem(key);
      } catch {
        return null;
      }
    },
    setItem(key: string, value: string): void {
      try {
        getStorage().setItem(key, value);
        fallback.delete(key);
      } catch {
        fallback.set(key, value);
      }
    },
    removeItem(key: string): void {
      try {
        getStorage().removeItem(key);
        fallback.delete(key);
      } catch {
        // Do not allow a failed deletion to resurrect a signed-out session in this tab.
        fallback.set(key, null);
      }
    },
  };
}

export const localStore = createStorage(() => window.localStorage);
export const sessionStore = createStorage(() => window.sessionStorage);
