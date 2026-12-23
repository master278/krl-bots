/**
 * Ed25519 public key that verifies KRL BOTS license keys.
 * The matching private key lives in license-keys/private.pem (never committed)
 * and is only used by scripts/issue-license.mjs.
 */
export const LICENSE_PUBLIC_KEY = `-----BEGIN PUBLIC KEY-----
MCowBQYDK2VwAyEAYENUSZzBgYr8TyxchmPVcIUHAJFij7ZK7vh8KHQZvFA=
-----END PUBLIC KEY-----
`;
