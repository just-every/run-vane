// Select the nearest old time before, at and after each distinct new time, from
// every context that has a page then. Only the chain's own nearest times can be
// a new page's neighbors, so other contexts add no rows: a visitor's next page
// costs the same however many different pages came before it.
// Clean canonical chains have visit IDs on every old timed page; newly queued
// pages have none. Each old tied-time group contributes only its first and
// last token. New groups likewise retain both exact endpoints; their actual
// queued multiplicities are carried separately into visit facts/frequencies.
export const neighborhoodSql = [
 `INSERT INTO vane_visit_bulk_buckets(context,at_offset)
  WITH points AS (
   SELECT DISTINCT site,day,visitor,at_offset FROM vane_visit_bulk_new_groups
  ), contexts AS MATERIALIZED (
   SELECT p.site,p.day,p.visitor,p.at_offset,cx.context,
    (SELECT g.at_offset FROM vane_raw_groups g
     WHERE g.context=cx.context AND g.at_offset=p.at_offset AND g.visit_id IS NOT NULL LIMIT 1) AS here,
    (SELECT g.at_offset FROM vane_raw_groups g
     WHERE g.context=cx.context AND g.at_offset<p.at_offset AND g.visit_id IS NOT NULL
     ORDER BY g.at_offset DESC LIMIT 1) AS before,
    (SELECT g.at_offset FROM vane_raw_groups g
     WHERE g.context=cx.context AND g.at_offset>p.at_offset AND g.visit_id IS NOT NULL
     ORDER BY g.at_offset ASC LIMIT 1) AS after
   FROM points p JOIN vane_raw_contexts cx
    ON cx.site=p.site AND cx.day=p.day AND cx.visitor=p.visitor AND cx.kind='pageview'
  ), nearest AS (
   SELECT site,day,visitor,at_offset,MAX(before) AS before,MIN(after) AS after
   FROM contexts GROUP BY site,day,visitor,at_offset
  ), boundaries AS (
   SELECT context,here AS at_offset FROM contexts
   UNION
   SELECT c.context,c.before FROM contexts c JOIN nearest n USING(site,day,visitor,at_offset) WHERE c.before=n.before
   UNION
   SELECT c.context,c.after FROM contexts c JOIN nearest n USING(site,day,visitor,at_offset) WHERE c.after=n.after
  ) SELECT context,at_offset FROM boundaries WHERE at_offset IS NOT NULL`,
 `INSERT INTO vane_visit_bulk_neighbors(rank,raw_id,site,day,visitor,context,at_offset,token,at,engaged,scroll,gap,old_visit,
   next_id,next_at_offset,old_prev_rank,old_next_rank)
  WITH source AS (
   SELECT e.raw_id,g.site,g.day,g.visitor,g.context,g.at_offset,e.token,g.at,
    d.engaged_at AS engaged,COALESCE(d.scroll,-1) AS scroll,c.gap,NULL AS old_visit
   FROM vane_visit_bulk_new_groups g CROSS JOIN vane_raw_occurrences e ON e.raw_id IN (g.first_raw,g.last_raw)
   JOIN vane_visit_bulk_chains c ON c.site=g.site AND c.day=g.day AND c.visitor=g.visitor
   LEFT JOIN vane_raw_details d ON d.raw_id=e.raw_id
   UNION ALL
   SELECT e.raw_id,c.site,c.day,c.visitor,g.context,g.at_offset,e.token,g.at_offset+unixepoch(c.day)*1000,
    d.engaged_at,COALESCE(d.scroll,-1),chain.gap,g.visit_id
   FROM vane_visit_bulk_buckets b CROSS JOIN vane_raw_groups g ON g.context=b.context AND g.at_offset=b.at_offset
   CROSS JOIN vane_raw_occurrences e ON e.raw_id IN (
    (SELECT edge.raw_id FROM vane_raw_occurrences edge WHERE edge.group_id=g.group_id
     ORDER BY substr(edge.token,1,4),edge.token LIMIT 1),
    (SELECT edge.raw_id FROM vane_raw_occurrences edge WHERE edge.group_id=g.group_id
     ORDER BY substr(edge.token,1,4) DESC,edge.token DESC LIMIT 1)
   ) JOIN vane_raw_contexts c ON c.context=g.context
   JOIN vane_visit_bulk_chains chain ON chain.site=c.site AND chain.day=c.day AND chain.visitor=c.visitor
   LEFT JOIN vane_raw_details d ON d.raw_id=e.raw_id WHERE g.visit_id IS NOT NULL
  ), ranked AS (
   SELECT *,ROW_NUMBER() OVER (ORDER BY site,day,visitor,at_offset,token) AS rank FROM source
  ) SELECT rank,raw_id,site,day,visitor,context,at_offset,token,at,engaged,scroll,gap,old_visit,
   LEAD(raw_id) OVER chain,LEAD(at_offset) OVER chain,
   MAX(CASE WHEN old_visit IS NOT NULL THEN rank END) OVER
    (PARTITION BY site,day,visitor ORDER BY rank ROWS BETWEEN UNBOUNDED PRECEDING AND 1 PRECEDING),
   MIN(CASE WHEN old_visit IS NOT NULL THEN rank END) OVER
    (PARTITION BY site,day,visitor ORDER BY rank ROWS BETWEEN 1 FOLLOWING AND UNBOUNDED FOLLOWING)
  FROM ranked WINDOW chain AS (PARTITION BY site,day,visitor ORDER BY rank)`,
 // Interior old ties have a later old token at the same time, so their old
 // and new on-page contributions are both zero. The retained extrema preserve
 // every transition between timestamps, including the final old predecessor.
 // A retained first token can stand in for an omitted same-time predecessor:
 // its zero contribution is removed and restored unchanged. Full first/last
 // visit endpoints still come from visit facts, not this sparse neighborhood.
 `INSERT INTO vane_visit_bulk_pages(raw_id,site,day,visitor,context,at_offset,token,at,engaged,scroll,gap,
   old_visit,next_id,old_on_page,on_page)
  SELECT n.raw_id,n.site,n.day,n.visitor,n.context,n.at_offset,n.token,n.at,n.engaged,n.scroll,n.gap,n.old_visit,n.next_id,
   CASE WHEN old_next.at_offset-n.at_offset<=n.gap THEN old_next.at_offset-n.at_offset ELSE COALESCE(n.engaged-n.at,0) END,
   CASE WHEN n.next_at_offset-n.at_offset<=n.gap THEN n.next_at_offset-n.at_offset ELSE COALESCE(n.engaged-n.at,0) END
  FROM vane_visit_bulk_neighbors n LEFT JOIN vane_visit_bulk_neighbors old_next ON old_next.rank=n.old_next_rank
  WHERE n.old_visit IS NULL OR n.rank IN (SELECT old_prev_rank FROM vane_visit_bulk_neighbors WHERE old_visit IS NULL)`,
]
