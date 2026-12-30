import { keepPreviousData, QueryClient, useMutation, useQuery } from "@tanstack/react-query";
import type { Location, Person, Session } from "../../shared/types.ts";

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) { super(message); this.status = status; }
}

export async function api<T>(path: string, method = "GET", body?: unknown): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      ...(body !== undefined && { body: JSON.stringify(body), headers: { "content-type": "application/json" } }),
      signal: AbortSignal.timeout(20_000),
    });
  } catch { throw new ApiError(0, "Can't reach the server. Check your connection and try again."); }
  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => null);
  if (!response.ok) {
    // The session ended: reloading it shows the sign-in page.
    if (response.status === 401 && path !== "/login") void queryClient.invalidateQueries({ queryKey: ["/session"] });
    throw new ApiError(response.status, data?.error ?? "The server didn't respond properly. Try again.");
  }
  return data as T;
}

export const queryClient = new QueryClient({
  defaultOptions: { queries: { staleTime: 5_000, retry: (n, e) => n < 2 && e instanceof ApiError && (e.status === 0 || e.status >= 500) } },
});

/** Loads an address of the API. The address is also the cache key. */
export const useApi = <T,>(path: string, enabled = true) => useQuery({ queryKey: [path], queryFn: () => api<T>(path), enabled });
/** Keeps showing the old page while the next one loads. */
export const usePaged = <T,>(path: string) => useQuery({ queryKey: [path], queryFn: () => api<T>(path), placeholderData: keepPreviousData });
export const useSession = () => useApi<Session>("/session");
export const useLocations = () => useApi<Location[]>("/locations");
export const usePeople = (enabled: boolean) => useApi<Person[]>("/people", enabled);

/** Sends a change, then refreshes everything on screen, because one change can affect several lists. */
export function useAction<Input = void, Output = void>(send: (input: Input) => Promise<Output>, onDone?: (output: Output, input: Input) => void) {
  return useMutation({
    mutationFn: send,
    onSuccess: async (output, input) => { await queryClient.invalidateQueries(); onDone?.(output, input); },
  });
}
