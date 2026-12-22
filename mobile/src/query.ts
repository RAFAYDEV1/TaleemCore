import AsyncStorage from '@react-native-async-storage/async-storage';
import { createAsyncStoragePersister } from '@tanstack/query-async-storage-persister';
import { QueryClient } from '@tanstack/react-query';

const DAY = 86_400_000;
export const queryClient = new QueryClient({ defaultOptions: { queries: { staleTime: 30_000, gcTime: 7 * DAY, retry: 1 } } });
// The last loaded data survives restarts, so the app still opens with something when offline.
export const persister = createAsyncStoragePersister({ storage: AsyncStorage, key: 'query-cache.v1' });
export const maxCacheAge = 7 * DAY;

export async function clearCache() {
  queryClient.clear();
  await persister.removeClient();
}
