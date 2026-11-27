/**
 * Where the shared roster lives. Empty on the website, where the API shares its
 * origin; the installed Android app serves its own files from https://localhost,
 * so it is built (mode `capacitor`) with the deployment URL set.
 */
export const API_BASE = (import.meta.env.VITE_API_BASE ?? '').replace(/\/+$/, '');

/** A failed API call that keeps its HTTP status, so callers can react to 401/403. */
export class ApiError extends Error {
  status: number;
  /** The server's JSON body, for flags such as `pending` on a join request. */
  data: Record<string, unknown> | null;

  constructor(message: string, status: number, data: Record<string, unknown> | null = null) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.data = data;
  }
}
