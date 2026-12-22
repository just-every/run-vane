import { writeFileSync } from 'node:fs'

/** Everything the move cost: door calls, refusals, what a person had to do, what the agent asked and what it had to work out itself. */
export function moveLog(ask) {
  const trace = [], people = [], questions = [], worked = []
  let phase = 'start', turn = 0
  return {
    trace, people, questions, worked,
    phase(name) { phase = name },
    async call(tool, args = {}) {
      const started = Date.now(), answer = await ask(tool, args)
      const { document, ...rest } = args
      trace.push({ phase, tool, args: { ...rest, ...(document ? { document: `(${document.length} characters)` } : {}) }, ms: Date.now() - started, refused: Boolean(answer?.isError), answer: answer?.isError ? { error: answer.error, text: answer.result?.content?.[0]?.text } : answer })
      return answer
    },
    write(tool, args) { return this.call(tool, { ...args, idempotency_key: `ga4-move-${++turn}` }) },
    /** A step only a person can take, and who reserves it. */
    person(who, what, why) { people.push({ phase, who, what, why }) },
    /** A question the agent has to put to the owner. */
    question(text, answer) { questions.push({ phase, text, answer }) },
    /** Something the agent typed or worked out itself because no tool or file gave it. */
    typed(what) { worked.push({ phase, what }) },
    summary() {
      const by = Object.fromEntries([...new Set(trace.map(t => t.phase))].map(p => [p, { calls: trace.filter(t => t.phase === p).length, refusals: trace.filter(t => t.phase === p && t.refused).length, seconds: Math.round(trace.filter(t => t.phase === p).reduce((n, t) => n + t.ms, 0) / 100) / 10 }]))
      return { calls: trace.length, refusals: trace.filter(t => t.refused).length, by, person_steps: people.length, questions: questions.length, typed_by_hand: worked.length }
    },
    save(file) { if (file) writeFileSync(file, [...trace.map(t => ({ kind: 'call', ...t })), ...people.map(p => ({ kind: 'person', ...p })), ...questions.map(q => ({ kind: 'question', ...q })), ...worked.map(w => ({ kind: 'typed', ...w })), { kind: 'summary', ...this.summary() }].map(x => JSON.stringify(x) + '\n').join('')) },
  }
}
