// The homepage's one story: Juniper Coffee, an invented shop, launches a cold
// brew subscription in the week of Mon, Oct 12, 2026, four weeks after it
// started counting with Vane. Every figure that appears in more than one
// section lives here so the sections always agree.
export const site = 'juniper.example'
export const vaneHost = 'vane.juniper.example'
export const launchPost = '/blog/cold-brew'
export const goals = 5 // the three found in the old reports, and the two named on setup day

// The tag as Settings shows it: the installation's own address and the site's id. In a narrow box it breaks before /vane.js.
export const tag = `&lt;script defer src=&quot;https://${vaneHost}<wbr>/vane.js&quot; data-site=&quot;jc&quot;&gt;&lt;/script&gt;`

// Daily unique visitors, Mon Oct 12 to Sun Oct 18. The daily salt means a
// visitor counts once per day, so the week's unique visitors are their sum
// (METRIC-001): 21,640.
const week = [1520, 4812, 3920, 3300, 2860, 2560, 2668]
export const weekVisitors = week.reduce((sum, visitors) => sum + visitors, 0) // 21,640
export const today = week[1] // 4,812 on launch Tuesday
export const yesterday = week[0] // Mon, Oct 12: a one-day report compares with the day before
export const weekVisits = 29115
export const weekPageviews = 48630
export const hackerNews = { today: 1904, week: 3120 }
export const signups = { today: 212, yesterday: 96 }
export const order = { subscribed: 388, revenue: 9312 }

// Unique visitors per hour, midnight to midnight, on launch Tuesday and on the
// Monday before it. A visitor who stays past the hour counts in both hours, so
// a day's hours add up to a little more than its unique visitors.
export const hourly = {
  tuesday: [14, 9, 6, 5, 6, 12, 28, 52, 86, 318, 524, 612, 668, 590, 472, 391, 318, 262, 214, 176, 140, 104, 72, 46],
  monday: [10, 7, 5, 4, 5, 10, 24, 48, 82, 108, 124, 132, 138, 130, 122, 116, 110, 98, 84, 72, 60, 44, 30, 18],
}
export const now = 5 // visitors in the last five minutes, late on Tuesday evening

export const n = (value: number) => value.toLocaleString('en-US')
export const dollars = (value: number) => value.toLocaleString('en-US', { style: 'currency', currency: 'USD' })
export const rise = (value: number, before: number) => `${Math.round((value / before - 1) * 100)}%`
