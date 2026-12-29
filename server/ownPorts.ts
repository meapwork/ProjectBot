/**
 * Ports on this computer that lead to a ProjectBot somewhere else (servers.ts). A preview must never show one: a
 * phone on the network would then be inside that server. parsePreviewPort checks this list for every kind of preview.
 */
export const TUNNEL_PORTS = new Set<number>();
