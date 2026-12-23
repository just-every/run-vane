/** The owner's side of /agents/keys, and an agent on the owner's computer that holds a key. */
export async function ownKeys(app, cookie = app.owner) {
  const response = await app.request('/agents/api/keys', { headers: { cookie } })
  return { status: response.status, ...await response.json() }
}

export async function makeKey(app, access, { name = `${access} agent`, days = 30, cookie = app.owner } = {}) {
  const response = await app.post('/agents/api/keys', { name, access, days }, cookie)
  return { status: response.status, ...await response.json() }
}

export const stopKey = (app, agent, cookie = app.owner) => app.post(`/agents/api/agents/${encodeURIComponent(agent)}/revoke`, {}, cookie)

/** MCP as Claude Code and Codex speak it: one bearer, sent on every request. */
export function ownAgent(app, token) {
  let id = 0
  const rpc = async (method, params = {}) => {
    const response = await app.request('/mcp', { method: 'POST', headers: { accept: 'application/json, text/event-stream', 'content-type': 'application/json',
      'mcp-protocol-version': '2025-06-18', authorization: `Bearer ${token}` }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }) })
    return { status: response.status, body: await response.json() }
  }
  const call = async (name, args = {}, requestState) => {
    const { status, body } = await rpc('tools/call', { name, arguments: args, ...(requestState ? { requestState } : {}) })
    if (status !== 200 || body.error) return { status, error: body.error?.data?.code ?? body.error?.message ?? body.code }
    const { result } = body, error = result._meta?.['com.runeditrun/error']
    return result.isError ? { status, error: error.code, approval: error.approval, requestState: result.requestState } : { status, result: result.structuredContent }
  }
  const tools = async () => (await rpc('tools/list')).body.result?.tools
  return { rpc, call, tools }
}
