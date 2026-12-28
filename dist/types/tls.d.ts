/**
 * True for a server on the developer's own PC or local network. TLS is off by default
 * only for these. Looks at the text of the host and makes no DNS lookup.
 */
export declare function isLocalServer(cluster: string, host: string): boolean;
