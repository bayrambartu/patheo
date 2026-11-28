"use server";

import { and, count, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { auth } from "@/auth";
import { db } from "@/db";
import { profileItems, profiles } from "@/db/schema";
import {
  LOCALES,
  MAX_ITEMS_PER_USER,
  SENIORITIES,
  parseItemForm,
} from "@/lib/profile-items";

export type SaveState = { ok?: boolean; error?: string } | undefined;

async function requireUserId() {
  const session = await auth();
  if (!session?.user?.id) redirect("/login");
  return session.user.id;
}

const basicsSchema = z.object({
  targetRole: z.string().trim().max(100, "Target role is too long (max 100)."),
  seniority: z.union([z.enum(SENIORITIES), z.literal("")]),
  yearsOfExperience: z
    .string()
    .trim()
    .regex(/^\d{0,2}$/, "Years of experience must be a whole number from 0 to 60.")
    .refine((v) => v === "" || Number(v) <= 60, "Years of experience can't exceed 60."),
  defaultCvLocale: z.enum(LOCALES),
});

export async function saveBasicsAction(
  _prev: SaveState,
  formData: FormData,
): Promise<SaveState> {
  const userId = await requireUserId();

  const parsed = basicsSchema.safeParse({
    targetRole: formData.get("targetRole") ?? "",
    seniority: formData.get("seniority") ?? "",
    yearsOfExperience: formData.get("yearsOfExperience") ?? "",
    defaultCvLocale: formData.get("defaultCvLocale") ?? "en",
  });
  if (!parsed.success) {
    return { error: parsed.error.issues[0]?.message ?? "Invalid input." };
  }
  const d = parsed.data;

  const values = {
    targetRole: d.targetRole || null,
    seniority: d.seniority || null,
    yearsOfExperience: d.yearsOfExperience === "" ? null : Number(d.yearsOfExperience),
    defaultCvLocale: d.defaultCvLocale,
    updatedAt: new Date(),
  };

  // First time the basics are filled in counts as finishing onboarding.
  const existing = await db.query.profiles.findFirst({
    where: eq(profiles.userId, userId),
    columns: { onboardingCompletedAt: true },
  });
  const onboardingCompletedAt =
    existing?.onboardingCompletedAt ?? (values.targetRole ? new Date() : null);

  await db
    .insert(profiles)
    .values({ userId, ...values, onboardingCompletedAt })
    .onConflictDoUpdate({
      target: profiles.userId,
      set: { ...values, onboardingCompletedAt },
    });

  revalidatePath("/profile");
  return { ok: true };
}

export async function saveItemAction(
  _prev: SaveState,
  formData: FormData,
): Promise<SaveState> {
  const userId = await requireUserId();

  const idRaw = String(formData.get("id") ?? "");

  // Editing: load the item first (scoped by user id, so one user can never touch
  // another user's item) and validate against ITS type, not the submitted one.
  let existing: typeof profileItems.$inferSelect | undefined;
  if (idRaw) {
    if (!z.uuid().safeParse(idRaw).success) return { error: "Item not found." };
    existing = await db.query.profileItems.findFirst({
      where: and(eq(profileItems.id, idRaw), eq(profileItems.userId, userId)),
    });
    if (!existing) return { error: "Item not found." };
    formData.set("type", existing.type);
  }

  const parsed = parseItemForm(formData);
  if (!parsed.ok) return { error: parsed.error };
  const data = parsed.data;

  if (existing) {
    // Cached translations describe the old wording, so they are dropped when
    // the text they were made from changes.
    const textChanged =
      existing.title !== data.title ||
      (existing.description ?? null) !== data.description ||
      existing.locale !== data.locale;

    await db
      .update(profileItems)
      .set({
        ...data,
        ...(textChanged ? { translations: {} } : {}),
        updatedAt: new Date(),
      })
      .where(and(eq(profileItems.id, existing.id), eq(profileItems.userId, userId)));
  } else {
    const [{ total }] = await db
      .select({ total: count() })
      .from(profileItems)
      .where(eq(profileItems.userId, userId));
    if (total >= MAX_ITEMS_PER_USER) {
      return { error: `You can store up to ${MAX_ITEMS_PER_USER} profile entries.` };
    }
    await db.insert(profileItems).values({ ...data, userId, source: "manual" });
  }

  revalidatePath("/profile");
  return { ok: true };
}

export async function deleteItemAction(formData: FormData): Promise<void> {
  const userId = await requireUserId();
  const id = String(formData.get("id") ?? "");
  if (!z.uuid().safeParse(id).success) return;

  await db
    .delete(profileItems)
    .where(and(eq(profileItems.id, id), eq(profileItems.userId, userId)));
  revalidatePath("/profile");
}
