/** `vane_events` read by day: the same rows, with the columns that the notes beside a figure need. The view starts at a
 * site's occurrences, so a week read through it costs as much as everything the site has kept. This one takes the contexts
 * of the days asked for first. The joins are CROSS so that the order holds without table statistics. */
export const eventsByDay = `(SELECT s.site_id,c.day,c.kind,json_extract(c.dimensions,'$[0]') AS path,json_extract(c.dimensions,'$[3]') AS hostname,json_extract(c.dimensions,'$[24]') AS import_job,
  CASE WHEN typeof(vi.value)='blob' THEN lower(hex(vi.value)) ELSE vi.value END AS visitor,g.at_offset+coalesce(unixepoch(c.day)*1000,0) AS at
  FROM vane_raw_sites s CROSS JOIN vane_raw_contexts c ON c.site=s.site CROSS JOIN vane_raw_groups g ON g.context=c.context CROSS JOIN vane_raw_occurrences e ON e.group_id=g.group_id
  LEFT JOIN vane_raw_identities vi ON vi.identity=c.visitor)`
