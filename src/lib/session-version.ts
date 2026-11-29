/**
 * Session revocation rules, pure (no server-only or database imports) so they
 * can be unit-tested with an injected lookup.
 *
 * A session token carries the user's session_version from sign-in (`sv`). It is
 * valid only while the user still exists and the version is unchanged.
 */

type Decodable = { sub?: string | null; sv?: number | null };

/** The user's current session_version, or null when the user no longer exists. */
export type SessionVersionLookup = (userId: string) => Promise<number | null>;

/** Is this already-decoded token still current? Fails closed on any error. */
export async function isTokenCurrent(
  token: Decodable | null | undefined,
  lookup: SessionVersionLookup,
  onError: (error: unknown) => void = () => {},
): Promise<boolean> {
  if (!token?.sub) return false;
  try {
    const current = await lookup(token.sub);
    // Tokens issued before session versions existed have no sv: not current.
    return current !== null && typeof token.sv === "number" && token.sv === current;
  } catch (error) {
    onError(error);
    return false;
  }
}

/**
 * Wraps Auth.js's jwt.decode so that EVERY path that decodes the session cookie
 * (auth(), sign-out, and the "already signed in" check inside the OAuth
 * callback, which does not run the jwt callback) sees a revoked token as no
 * token at all.
 */
export function withSessionVersionCheck<P, T extends Decodable>(
  decode: (params: P) => Promise<T | null>,
  lookup: SessionVersionLookup,
  onError?: (error: unknown) => void,
): (params: P) => Promise<T | null> {
  return async (params) => {
    const token = await decode(params);
    return (await isTokenCurrent(token, lookup, onError)) ? token : null;
  };
}

/**
 * The version to stamp into a fresh token. Prefers the version read together
 * with the credentials (so a password change committed after that read leaves a
 * stale, rejected token), else the version just read from the user row.
 */
export function versionForNewToken(fromSignIn: unknown, fromRow: number): number {
  return typeof fromSignIn === "number" ? fromSignIn : fromRow;
}

/**
 * Our decode returns null for a revoked cookie (password changed, user deleted),
 * which makes Auth.js throw "Invalid JWT" inside session handling and log it as
 * a JWTSessionError on EVERY request from that device until it signs in again.
 * That is expected, not an error: this recognises exactly that one.
 */
export function isDeliberateRevocation(error: Error): boolean {
  const cause = error.cause;
  const inner =
    cause && typeof cause === "object" && "err" in cause ? (cause as { err: unknown }).err : cause;
  return (
    (error as { type?: string }).type === "JWTSessionError" &&
    inner instanceof Error &&
    inner.message === "Invalid JWT"
  );
}
