const KEY = 'lead-intake.apiKey';

// Browser storage can be unavailable (privacy modes), so every access is guarded.
export const apiKeyStorage = {
  get(): string | null {
    try {
      return localStorage.getItem(KEY);
    } catch {
      return null;
    }
  },
  set(value: string) {
    try {
      localStorage.setItem(KEY, value);
    } catch {
      /* keep the session in memory only */
    }
  },
  clear() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* nothing to clear */
    }
  },
};
