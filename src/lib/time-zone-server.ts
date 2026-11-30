import "server-only";
import { cookies } from "next/headers";
import { TIME_ZONE_COOKIE, normalizeTimeZone, todayIn } from "./time-zone";

/**
 * CONTRACT (orchestrator, v1 polish P-T). Reads the viewer's time zone cookie.
 * Uses `cookies()`, so render-time callers must sit inside <Suspense> (every
 * page under the app layout already does, behind AuthGate).
 */
export async function getUserTimeZone(): Promise<string> {
  const store = await cookies();
  return normalizeTimeZone(store.get(TIME_ZONE_COOKIE)?.value);
}

/** Today in the viewer's time zone, "YYYY-MM-DD". */
export async function getUserToday(): Promise<string> {
  return todayIn(await getUserTimeZone());
}
