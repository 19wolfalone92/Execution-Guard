# Isolated global_stop_status candidate

Upstream source: 19wolfalone92/Execution-Guard at
c248e177613b75111f10d32d67cf309406160ca1. The source snapshot is pinned by
Git blob IDs in the accompanying evidence. This change is NOT deployed.

The existing private MCP owner and eg:read checks protect the new tool. It is
advertised only in an explicitly enabled, configured isolated Preview. Its
arguments are empty. It never accepts a URL, query, token, grant or pin from
the caller. Without a trusted host pin, private STOP_OBSERVER binding,
STOP_READ_OIDC and runtime version metadata it fails closed. Production
configuration does not advertise or call the tool.

The trusted reader receives a transient OIDC token and a fresh nonce.
The returned Ed25519 receipt is verified against the independently provisioned
pin, exact caller identity/version, source, grant, nonce and time. The receiver
must independently verify the provider token and current grant/revocation;
this local adapter cannot establish that the provider really did so.
Neither STOP nor ALLOW is a permit. No token, key, DB handle, write, lease,
dispatch, retry or public endpoint is exposed.

The existing Worker service binding is same-account only. No cross-account
route, provider identity, grant, registry, billing status or actual deployment
is established by this patch. Do not mount it until a separate authorized
private route and independently qualified receiver exist. Do not modify the
authoritative STOP store or Production. The legacy OAuth configuration and
Preview readiness checks still apply.

Run offline: node --test test/global-stop-status-dev.test.mjs test/mcp-schema.test.mjs
Tests use real local Ed25519 signatures with synthetic OIDC and bridge data;
they are not provider, cross-host, OAuth or deployment qualification.
