import { useState } from 'react';
import { api } from './client';
import { queryClient } from './query';

/** One write with its busy and error state. Resolves to true when the server accepted it. */
export function useSubmit() {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(path: string, body: object, method: 'POST' | 'PATCH' | 'PUT' = 'POST') {
    setBusy(true);
    setError('');
    try {
      await api(path, { method, body });
      await queryClient.invalidateQueries();
      return true;
    } catch (err: any) {
      setError(err.message);
      if (err.status === 409) void queryClient.invalidateQueries(); // already done elsewhere: show the current state
      return false;
    } finally {
      setBusy(false);
    }
  }
  return { busy, error, submit };
}
