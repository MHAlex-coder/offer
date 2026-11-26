import { useEffect, useState } from 'react';

/** useState som sparas i webbläsarens localStorage, så att data finns kvar mellan besök. */
export function useLocalStorage(key, initial) {
  const [value, setValue] = useState(() => {
    const fallback = typeof initial === 'function' ? initial() : initial;
    try {
      const raw = localStorage.getItem(key);
      return raw != null ? JSON.parse(raw) : fallback;
    } catch {
      return fallback;
    }
  });

  useEffect(() => {
    try {
      if (value === null || value === undefined) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(value));
    } catch (err) {
      console.warn(`Kunde inte spara "${key}" i webbläsaren`, err);
      window.dispatchEvent(new CustomEvent('ov-storage-error', { detail: key }));
    }
  }, [key, value]);

  return [value, setValue];
}
