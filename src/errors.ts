/** The Logto user has no Discord identity, or no token stored for it. */
export class NeedsLinkError extends Error {}

/** Tokens are missing, expired beyond refresh, revoked, or lack `role_connections.write`. */
export class NeedsReauthError extends Error {}
