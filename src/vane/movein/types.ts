export interface MoveinEnvironment { DB: D1Database }
export interface MoveinActor {
  id: string; role: string;
  /** Rights beyond the owner's own that every batch must still find true, for an agent acting for the owner. */
  authority?: { sql: string; params: unknown[] };
  /** D1 statements the caller spends outside the kit in the same request. */
  reserve?: number;
}
import type { Config } from '../core';
export type SitePolicy = Config;
export interface ImportSite { id: string; origin: string; config_json: string; version: number }
export interface SafeEvent {
  id: string; day: string; kind: string; path: string; source: string; campaign: string;
  consent: null; sample_rate: null;
}
export interface DiscardedCounts {
  sessionIds: number; pageTitles: number; websiteIds: number; sourceEventIds: number;
  rawQueries: number; referrerPaths: number; referrerQueries: number;
  excludedPaths: number; extraFields: number;
}
export class MoveinError extends Error {
  code: string;
  status: number;
  constructor(code: string, status = 400, message = code) { super(message); this.code = code; this.status = status; this.name = 'MoveinError'; }
}
