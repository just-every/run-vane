import { rows, type Env } from '../core'

export const redirectLimit = 100
export const activeRedirects = `w.kind='redirect' AND json_extract(w.payload_json,'$.state') IN ('approved','verified')
 AND c.id=json_extract(w.payload_json,'$.connectionId') AND c.site_id=w.site_id AND c.revoked_at IS NULL
 AND EXISTS(SELECT 1 FROM oa_operators o WHERE o.id=json_extract(w.payload_json,'$.approvedBy') AND o.role='owner' AND o.status='active')`

// The authenticated adapter receives only its approved paths. It sends no visitor path or metadata.
export function redirectRules(env: Env, connectionId: string, siteId: string, credentialHash: string) {
 return rows<{source:string; destination:string}>(env, `SELECT json_extract(w.payload_json,'$.source') AS source,
  json_extract(w.payload_json,'$.destination') AS destination FROM vane_agent_work w
  JOIN vane_proxy_connections c ON c.id=? JOIN vane_sites s ON s.id=w.site_id
  WHERE w.site_id=? AND c.credential_hash=? AND c.site_origin=s.origin AND ${activeRedirects} LIMIT ?`,
  connectionId,siteId,credentialHash,redirectLimit)
}
