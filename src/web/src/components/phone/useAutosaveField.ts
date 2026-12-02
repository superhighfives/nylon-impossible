import { useCallback, useEffect, useRef, useState } from "react";

/** How long typing pauses before an edit is saved. */
export const AUTOSAVE_MS = 400;

/**
 * A text field that saves itself: typing updates local state immediately and
 * commits after a short pause, on blur, and on unmount — there's no Save
 * button anywhere. While the field isn't being edited it follows `remote`, so
 * a change synced from another device shows up.
 *
 * "Being edited" is focus, not unsaved text: a refetch that lands while you're
 * in the field, between two saves, carries the older text (#892). The field
 * passes `onFocus` and `onBlur` through; leaving it saves what's left, or, if
 * nothing is, shows the latest `remote`.
 */
export function useAutosaveField(
  remote: string,
  commit: (value: string) => void,
) {
  const [value, setValue] = useState(remote);
  const dirty = useRef(false);
  const focused = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const latest = useRef({ value, commit, remote });
  latest.current = { value, commit, remote };

  useEffect(() => {
    if (!dirty.current && !focused.current) setValue(remote);
  }, [remote]);

  /** Saves what's been typed; false when there was nothing to save. */
  const flush = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (!dirty.current) return false;
    dirty.current = false;
    latest.current.commit(latest.current.value);
    return true;
  }, []);

  useEffect(() => () => void flush(), [flush]);

  const onChange = useCallback(
    (next: string) => {
      dirty.current = true;
      setValue(next);
      if (timer.current) clearTimeout(timer.current);
      timer.current = setTimeout(flush, AUTOSAVE_MS);
    },
    [flush],
  );

  const onFocus = useCallback(() => {
    focused.current = true;
  }, []);

  const onBlur = useCallback(() => {
    focused.current = false;
    if (!flush()) setValue(latest.current.remote);
  }, [flush]);

  return { value, onChange, onFocus, onBlur };
}
