export interface NewsletterResend {
 campaign:string
 sendAt:number
 timeZone:string
 audience:string
}

export interface GrowthOpportunity {
 type:string
 title:string
 figures:Record<string,number>
 evidence:string
 draftId:string
 draft:string
 resend?:NewsletterResend
}

export const resendAnchor=(id:string)=>`newsletter-resend-${id}`
export const resendLink=(siteId:string,briefId:string,draftId:string)=>
 `/app/sites/${encodeURIComponent(siteId)}?${new URLSearchParams({section:'settings',brief:briefId,resend:draftId})}#${encodeURIComponent(resendAnchor(draftId))}`

// Dismissals change what the owner sees without rewriting historical evidence.
export function visibleBrief<T extends {opportunities: {type:string}[]; shortfall:string|null}>(brief:T,dismissed:ReadonlySet<string>):T {
 const opportunities=brief.opportunities.filter(o=>!dismissed.has(o.type))
 return {...brief,opportunities,shortfall:opportunities.length<3?'Fewer than three supported opportunities; dismissed types stay hidden and missing evidence is not invented.':null}
}
