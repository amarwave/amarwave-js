/** 10.x.x.x, 127.x.x.x, 172.16.x.x to 172.31.x.x and 192.168.x.x */
const LOCAL_IPV4 = /^(?:(?:10|127)(?:\.\d{1,3}){3}|172\.(?:1[6-9]|2\d|3[01])(?:\.\d{1,3}){2}|192\.168(?:\.\d{1,3}){2})$/;

/**
 * True for a server on the developer's own PC or local network. TLS is off by default
 * only for these. Looks at the text of the host and makes no DNS lookup.
 */
export function isLocalServer(cluster: string, host: string): boolean {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  return cluster.toLowerCase() === 'local' ||
    h === 'localhost' || h.endsWith('.localhost') || h === '::1' || LOCAL_IPV4.test(h);
}
