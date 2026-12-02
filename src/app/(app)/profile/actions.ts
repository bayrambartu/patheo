"use server";

import { and, count, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { db } from "@/db";
import { profileItems, profiles } from "@/db/schema";
import {
  ITEM_META,
  LOCALES,
  MAX_ITEMS_PER_USER,
  SENIORITIES,
  duplicateCheckNeeded,
  findDuplicateItem,
  parseItemForm,
} from "@/lib/profile-items";
import { requireUserId } from "@/lib/session";

export type SaveState =
  | {
      ok?: boolean;
      error?: string;
      /** Set when the entry repeats an existing one and nothing was saved; resubmit with allowDuplicate=1 to save anyway. */
      duplicate?: { title: string; typeLabel: string };
    }
  | undefined;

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

const isHttpUrl = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === "http:" || u.protocol === "https:";
  } catch {
    return false;
  }
};

const CONTROL_CHARS = /[\u0000-\u001f\u007f]/;

const urlField = (label: string) =>
  z
    .string()
    .trim()
    .max(200, `${label} is too long (max 200).`)
    .refine((v) => !CONTROL_CHARS.test(v), `${label} contains invalid characters.`)
    .refine((v) => v === "" || isHttpUrl(v), `${label} must start with http:// or https://`);

/** Optional contact details printed on every CV. Only fields present in the form are saved. */
const contactSchema = z.object({
  phone: z
    .string()
    .trim()
    .max(40, "Phone is too long (max 40).")
    .regex(/^[0-9 +().-]*$/, "Phone can only contain digits, spaces and + ( ) - ."),
  location: z
    .string()
    .trim()
    .max(100, "Location is too long (max 100).")
    .refine((v) => !CONTROL_CHARS.test(v), "Location contains invalid characters."),
  linkedinUrl: urlField("LinkedIn link"),
  websiteUrl: urlField("Website link"),
  githubUrl: urlField("GitHub link"),
});
const CONTACT_FIELDS = ["phone", "location", "linkedinUrl", "websiteUrl", "githubUrl"] as const;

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

  const submitted = Object.fromEntries(
    CONTACT_FIELDS.filter((k) => formData.has(k)).map((k) => [k, String(formData.get(k) ?? "")]),
  );
  const contact = contactSchema.partial().safeParse(submitted);
  if (!contact.success) {
    return { error: contact.error.issues[0]?.message ?? "Invalid input." };
  }
  const contactValues = Object.fromEntries(
    Object.entries(contact.data).map(([k, v]) => [k, v === "" ? null : v]),
  );

  const values = {
    ...contactValues,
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

  // A repeat of an existing entry is only saved when the user confirms it.
  // An edit is only checked when its title or organisation changed.
  if (formData.get("allowDuplicate") !== "1" && duplicateCheckNeeded(existing, data)) {
    const sameType = await db
      .select({
        id: profileItems.id,
        type: profileItems.type,
        title: profileItems.title,
        organization: profileItems.organization,
      })
      .from(profileItems)
      .where(and(eq(profileItems.userId, userId), eq(profileItems.type, data.type)));
    const dup = findDuplicateItem(data, sameType, existing?.id);
    if (dup) return { duplicate: { title: dup.title, typeLabel: ITEM_META[data.type].label } };
  }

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
