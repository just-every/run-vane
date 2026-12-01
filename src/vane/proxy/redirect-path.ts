// Shared with the downloaded Next adapter. Keep this function self-contained.
export function redirectPath(path: unknown, publicPrefix: string): path is string {
 return typeof path === 'string' && path.length <= 120 && /^\/(?:[a-zA-Z0-9_-]+(?:\/[a-zA-Z0-9_-]+)*\/?)?$/.test(path)
  && !/^\/(?:api|_next)(?:\/|$)/i.test(path) && path !== publicPrefix && !path.startsWith(publicPrefix + '/')
}
