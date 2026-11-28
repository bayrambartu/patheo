import "server-only";
import { asc, desc, eq, sql } from "drizzle-orm";
import { db } from "@/db";
import { profileItems, profiles } from "@/db/schema";
import type { ItemView } from "./profile-items";

export async function getProfile(userId: string) {
  return db.query.profiles.findFirst({ where: eq(profiles.userId, userId) });
}

/** Newest and current entries first within each type. */
export async function listProfileItems(userId: string): Promise<ItemView[]> {
  const rows = await db
    .select({
      id: profileItems.id,
      type: profileItems.type,
      title: profileItems.title,
      organization: profileItems.organization,
      startDate: profileItems.startDate,
      endDate: profileItems.endDate,
      isCurrent: profileItems.isCurrent,
      description: profileItems.description,
      locale: profileItems.locale,
      skills: profileItems.skills,
      level: profileItems.level,
      source: profileItems.source,
      evidenceUrl: profileItems.evidenceUrl,
    })
    .from(profileItems)
    .where(eq(profileItems.userId, userId))
    .orderBy(
      desc(profileItems.isCurrent),
      sql`${profileItems.startDate} desc nulls last`,
      asc(profileItems.title),
    );
  return rows;
}
