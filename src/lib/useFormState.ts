import { useCallback, useState } from 'react';

/** useState for a form, plus a reset to its first values for after a successful save. */
export function useFormState<T>(initial: T) {
  const [first] = useState(initial);
  const [value, setValue] = useState(first);
  const reset = useCallback(() => setValue(first), [first]);
  return [value, setValue, reset] as const;
}
