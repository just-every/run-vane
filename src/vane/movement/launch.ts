import { dimensionSql } from '../analytics/schema'
import { day, rows, type Env } from '../core'
import type { Annotation } from '../definitions'
import type { Citation, Hypothesis } from './index'

export interface UnsupportedLaunch { evidence:Citation; reason:string }

export async function launchEvidence(env:Env,siteId:string,annotations:Annotation[],from:string,to:string,comparedFrom:string,comparedTo:string,reportLink:string) {
 const posts=annotations.flatMap(post=>post.launch?[{...post,...post.launch,baselineDay:day(Date.parse(comparedFrom)+Date.parse(post.day)-Date.parse(from))}]:[])
 const hypotheses:Hypothesis[]=[],checks:UnsupportedLaunch[]=[]
 if(!posts.length)return {hypotheses,checks}

 // Each launch uses its date through the end of the investigation window and
 // the same days by position in the baseline. Counts are native occurrences,
 // with the exact stored match value applied before any report source grouping.
 const counts=await rows<{position:number;now:number;previous:number;totalNow:number;totalThen:number}>(env,`
  WITH launches AS (
   SELECT key AS position, json_extract(value,'$.day') AS start,
    json_extract(value,'$.baselineDay') AS baseline, json_extract(value,'$.dimension') AS dimension,
    json_extract(value,'$.value') AS match
   FROM json_each(?1)
  ), periods AS (
   SELECT position, dimension, match, start, ?3 AS end, 1 AS current FROM launches
   UNION ALL
   SELECT position, dimension, match, baseline, ?4, 0 FROM launches
  ), observations AS (
   SELECT p.position, p.current, c.n,
    CASE p.dimension WHEN 'source' THEN ${dimensionSql('source','c.')} ELSE ${dimensionSql('campaign','c.')} END=p.match AS matched
   FROM periods p LEFT JOIN vane_analytics_cells c
    ON c.site_id=?2 AND c.day>=p.start AND c.day<p.end AND c.kind='pageview'
  )
  SELECT position, COALESCE(SUM(n) FILTER (WHERE current AND matched),0) AS now,
   COALESCE(SUM(n) FILTER (WHERE NOT current AND matched),0) AS previous,
   COALESCE(SUM(n) FILTER (WHERE current),0) AS totalNow,
   COALESCE(SUM(n) FILTER (WHERE NOT current),0) AS totalThen
  FROM observations GROUP BY position`,JSON.stringify(posts.map(({day,baselineDay,dimension,value})=>({day,baselineDay,dimension,value}))),siteId,to,comparedTo)

 for(const {position,now,previous,totalNow,totalThen} of counts){
  const post=posts[position],matchedIncrease=now-previous,totalIncrease=totalNow-totalThen
  const matchLabel=`${post.dimension==='source'?'Source':'UTM campaign'} “${post.value}”`
  const evidence:Citation={
   label:`${post.text} · ${matchLabel} · ${post.baselineDay} to ${comparedTo} → ${post.day} to ${to} (end dates excluded)`,
   href:post.url??reportLink+'#notes',unit:'matching page loads',now,then:previous,
   denominatorNow:totalNow,denominatorThen:totalThen,denominatorUnit:'accepted page loads',
  }
  if(!totalThen||totalIncrease<=0||matchedIncrease<=0){
   const reason=!totalThen?'The matched baseline has no accepted page loads.':totalIncrease<=0?'Accepted traffic did not rise in the matched days.':'Matching traffic did not increase.'
   checks.push({evidence,reason})
   continue
  }
  const percent=new Intl.NumberFormat('en-US',{style:'percent',maximumFractionDigits:1}).format(matchedIncrease/totalIncrease)
  hypotheses.push({
   category:'external-events',title:`Launch post “${post.text}” is consistent with the traffic increase`,score:65,confidence:'low',evidence:[evidence],
   disprove:'Check the post’s publication time and the tag on its link. A comparable rise before publication, or delivery records showing the same tag on other links, would weaken the launch hypothesis.',
   limitation:`Matching traffic added ${matchedIncrease} of the ${totalIncrease} net additional accepted page loads (${percent}). The comparison uses whole days, including launch day. Other links can share the same match, so this is an observed traffic contribution; the post’s causal effect is unknown.`,
  })
 }
 return {hypotheses,checks}
}
