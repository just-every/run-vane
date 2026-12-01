import { rows, type Env } from '../core'

export const redirectLimit = 100
export const activeRedirects = `r.revoked_at IS NULL AND c.revoked_at IS NULL AND c.site_origin=r.site_origin
 AND EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=r.approved_by AND o.role='owner' AND o.status='active')`

export interface RedirectRule {
 id:string; site_id:string; connection_id:string; site_origin:string; source:string; destination:string
 approved_by:string; approved_at:number; verified_at:number|null; revoked_at:number|null
}

// The authenticated adapter receives only its approved paths. It sends no visitor path or metadata.
export function redirectRules(env: Env, connectionId: string, siteId: string, credentialHash: string) {
 return rows<{source:string; destination:string}>(env, `SELECT r.source,r.destination FROM vane_redirect_rules r
  JOIN vane_proxy_connections c ON c.id=r.connection_id AND c.site_id=r.site_id JOIN vane_sites s ON s.id=r.site_id
  WHERE r.connection_id=? AND r.site_id=? AND c.credential_hash=? AND r.site_origin=s.origin AND ${activeRedirects} LIMIT ?`,
  connectionId,siteId,credentialHash,redirectLimit)
}
