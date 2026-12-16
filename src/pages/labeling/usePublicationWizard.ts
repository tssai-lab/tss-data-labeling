import { useEffect, useReducer, useRef, useState, type Dispatch, type SetStateAction } from 'react';
import { describeLabelingError, operationKey } from '@/services/labeling';
import type { Selection, SelectionItem } from '@/services/labelingWorkflow';
import type { ReworkScope } from './publicationFlow';

type WizardState<Receipt> = {
  selected: string[]; human: boolean; ai: boolean; aiUseReference: boolean; reopen: boolean;
  size: number | null; people: number | null; instructions: string; chosenAgents: string[];
  step: number; snapshot?: Selection; frozen: SelectionItem[];
  frozenAcceptedCount: number; receipt?: Receipt; error: string; epoch: number;
};
const configurationKeys = new Set(['selected', 'human', 'ai', 'aiUseReference', 'reopen', 'size', 'people', 'instructions', 'chosenAgents']);
function initialState<Receipt>(selected: string[]): WizardState<Receipt> {
  return { selected, human: true, ai: false, aiUseReference: false, reopen: false, size: 5, people: 1,
    instructions: '', chosenAgents: [], step: 0, frozen: [], frozenAcceptedCount: 0, error: '', epoch: 0 };
}
type Action<Receipt> = { type: 'reset'; selected: string[] }
  | { type: 'return'; step: number }
  | { type: 'set'; key: keyof WizardState<Receipt>; value: unknown };
function reduce<Receipt>(state: WizardState<Receipt>, action: Action<Receipt>): WizardState<Receipt> {
  if (action.type === 'reset') return { ...initialState<Receipt>(action.selected), epoch: state.epoch + 1 };
  if (action.type === 'return') return { ...state, step: action.step, snapshot: undefined,
    frozen: [], frozenAcceptedCount: 0, error: '', epoch: state.epoch + 1 };
  const old = state[action.key];
  const value = typeof action.value === 'function' ? action.value(old) : action.value;
  if (JSON.stringify(old) === JSON.stringify(value)) return state;
  return { ...state, [action.key]: value, ...(configurationKeys.has(action.key) ? {
    snapshot: undefined, frozen: [], frozenAcceptedCount: 0, epoch: state.epoch + 1,
    step: state.step === 2 ? 1 : state.step,
  } : {}) };
}

// Publication and rework differ only in their frozen scope and references.
// A configuration change invalidates confirmation, but network retries reuse keys.
export function usePublicationWizard<Receipt>({ projectId, specVersionId, initialSelection, rework }: {
  projectId: string; specVersionId?: string; initialSelection?: string[]; rework?: ReworkScope;
}) {
  const [state, dispatch] = useReducer(reduce<Receipt>, initialState<Receipt>(rework?.ids || initialSelection || []));
  const [busy, setBusy] = useState(false);
  const lock = useRef(false);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const attempts = useRef(new Map<string, string>());
  const identity = JSON.stringify([projectId, specVersionId, initialSelection || [], rework]);
  const latest = useRef({ identity, epoch: state.epoch });
  latest.current = { identity, epoch: state.epoch };
  useEffect(() => {
    attempts.current.clear();
    dispatch({ type: 'reset', selected: rework?.ids || initialSelection || [] });
  }, [identity]);
  const setter = <K extends keyof WizardState<Receipt>>(key: K): Dispatch<SetStateAction<WizardState<Receipt>[K]>> =>
    value => dispatch({ type: 'set', key, value });
  const attemptKey = (operation: string, signature: string) => {
    const fingerprint = JSON.stringify([identity, state.epoch, operation, signature]);
    if (!attempts.current.has(fingerprint)) attempts.current.set(fingerprint, operationKey());
    return attempts.current.get(fingerprint)!;
  };
  const execute = async (action: (isCurrent: () => boolean) => Promise<void>, operation = '操作') => {
    if (lock.current) return;
    lock.current = true; setBusy(true); setter('error')('');
    const epoch = state.epoch;
    const isCurrent = () => mounted.current && latest.current.identity === identity && latest.current.epoch === epoch;
    try { await action(isCurrent); }
    catch (reason) {
      if (!isCurrent()) return;
      const problem = reason as { status?: number; code?: string; message?: string };
      const missing = operation === '联合发布' && problem?.status === 404 && problem?.code === 'RESOURCE_NOT_FOUND';
      setter('error')(missing ? `发布服务或所选资源暂不可用，请刷新后重试；仍失败时请联系管理员。${describeLabelingError(reason, { includeRequestId: false })}`
        : `${operation}失败：${describeLabelingError(reason, { includeRequestId: false })}`);
    } finally { lock.current = false; if (mounted.current) setBusy(false); }
  };
  return { ...state, busy, execute, attemptKey,
    returnTo: (step: number) => dispatch({ type: 'return', step }),
    setSelected: setter('selected'), setHuman: setter('human'), setAi: setter('ai'), setAiUseReference: setter('aiUseReference'), setReopen: setter('reopen'),
    setSize: setter('size'), setPeople: setter('people'), setInstructions: setter('instructions'), setChosenAgents: setter('chosenAgents'),
    setStep: setter('step'), setSnapshot: setter('snapshot'), setFrozen: setter('frozen'),
    setFrozenAcceptedCount: setter('frozenAcceptedCount'), setReceipt: setter('receipt'), setError: setter('error') };
}
