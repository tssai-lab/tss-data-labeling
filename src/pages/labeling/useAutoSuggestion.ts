import { useEffect, useRef, useState } from 'react';

function readPreference(key: string) {
  try {
    return sessionStorage.getItem(key) === 'true';
  } catch {
    return false;
  }
}

export function useAutoSuggestion(actorId: string | undefined, assignmentId: string, sampleId: string) {
  const [preference, setPreference] = useState<{ key: string; enabled: boolean }>();
  const key = actorId ? 'labeling:assistant:auto-suggest:' + actorId : '';
  const autoSuggest = Boolean(key) &&
    (preference?.key === key ? preference.enabled : readPreference(key));
  const entry = useRef({ scope: '', available: false });

  useEffect(() => {
    const scope = key && sampleId ? [key, assignmentId, sampleId].join(':') : '';
    if (entry.current.scope !== scope) {
      entry.current = { scope, available: Boolean(scope) && autoSuggest };
    }
  }, [key, assignmentId, sampleId, autoSuggest]);

  function onAutoSuggestChange(enabled: boolean) {
    if (!key) return;
    if (!enabled) entry.current.available = false;
    setPreference({ key, enabled });
    try {
      sessionStorage.setItem(key, String(enabled));
    } catch {
      // Keep the preference for the current workspace when storage is unavailable.
    }
  }

  function consumeAutoSuggestion() {
    const { available } = entry.current;
    entry.current.available = false;
    return available;
  }

  return { autoSuggest, onAutoSuggestChange, consumeAutoSuggestion };
}
