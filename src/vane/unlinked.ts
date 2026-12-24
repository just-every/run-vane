import { moverText, type Mover } from './explain'
import { oneLine } from './paths'
// Mail programs turn any address they find in a message into a link, in the HTML part as well as in the plain text. A
// path, a source or a campaign is written by whoever visits, so in a message to the team it stays text: it is put on one
// line, and an invisible zero-width space goes on both sides of each character an address needs (the dot of a hostname,
// the colon of https:, the @ of a mailbox, the backslash of a shared folder). It reads exactly as it was collected.
const BREAK='\u200b'
export const unlinked=(text:string)=>oneLine(text).replace(/(?<=\S)[.:@\\\u3002\uff0e\uff61\uff1a\uff20](?=\S)/gu,`${BREAK}$&${BREAK}`)
/** What moved, as a message says it. */
export const sentMover=(m:Mover)=>moverText(m,unlinked(m.label))
