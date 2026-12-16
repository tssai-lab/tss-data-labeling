import { useEffect, useState } from 'react';
import { describeLabelingError } from '@/services/labeling';
import { listAssistantModels } from '@/services/labelingAssistant';

type ModelOption = { value: string; label: string };

function readPreference(key: string): string | null {
  try {
    return sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

export function useAssistantModels(actorId?: string) {
  const [attempt, setAttempt] = useState(0);
  const [catalog, setCatalog] = useState<{
    actorId: string;
    attempt: number;
    options: ModelOption[];
    error?: string;
  }>();
  const [preference, setPreference] = useState<{ actorId: string; connectionId: string }>();

  useEffect(() => {
    if (!actorId) return;
    const abort = new AbortController();
    void listAssistantModels(abort.signal)
      .then((models) => {
        if (abort.signal.aborted) return;
        const names = new Map<string, number>();
        for (const { modelVersion } of models)
          names.set(modelVersion, (names.get(modelVersion) || 0) + 1);
        setCatalog({
          actorId,
          attempt,
          options: models.map(({ connectionId, modelVersion }) => ({
            value: connectionId,
            label: names.get(modelVersion) === 1
              ? modelVersion
              : modelVersion + ' · ' + connectionId.slice(0, 8),
          })),
        });
      })
      .catch((error) => {
        if (!abort.signal.aborted)
          setCatalog({ actorId, attempt, options: [], error: describeLabelingError(error) });
      });
    return () => abort.abort();
  }, [actorId, attempt]);

  const current = catalog?.actorId === actorId && catalog?.attempt === attempt ? catalog : undefined;
  const options = current?.options ?? [];
  const key = actorId ? 'labeling:assistant:model:' + actorId : '';
  const preferred = preference && preference.actorId === actorId
    ? preference.connectionId
    : key && readPreference(key);
  const connectionId = options.find(({ value }) => value === preferred)?.value ??
    (options.length === 1 ? options[0].value : undefined);

  function select(connectionId: string) {
    if (!actorId || !options.some(({ value }) => value === connectionId)) return;
    setPreference({ actorId, connectionId });
    try {
      sessionStorage.setItem(key, connectionId);
    } catch {
      // Keep the selection in this assignment when storage is unavailable.
    }
  }

  return {
    connectionId,
    options,
    select,
    reload: () => setAttempt((value) => value + 1),
    loading: Boolean(actorId && !current),
    error: current?.error,
  };
}

export type AssistantModels = ReturnType<typeof useAssistantModels>;
