import { auth } from "@/auth";
import { buildAccountExport } from "@/lib/account-server";

/**
 * "Download my data". A route handler runs at request time, so auth() is
 * called directly. Only the signed-in user's rows, never secrets (see
 * buildAccountExport).
 */
const NO_STORE = "private, no-store";

export async function GET() {
  const session = await auth();
  const userId = session?.user?.id;
  if (!userId) {
    return Response.json(
      { error: "Not signed in." },
      { status: 401, headers: { "Cache-Control": NO_STORE } },
    );
  }

  let data;
  try {
    data = await buildAccountExport(userId);
  } catch {
    return Response.json(
      { error: "Could not build the export." },
      { status: 500, headers: { "Cache-Control": NO_STORE } },
    );
  }

  const day = data.exportedAt.slice(0, 10);
  return new Response(JSON.stringify(data, null, 2), {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": `attachment; filename="patheo-export-${day}.json"`,
      "Cache-Control": NO_STORE,
      "X-Content-Type-Options": "nosniff",
    },
  });
}
