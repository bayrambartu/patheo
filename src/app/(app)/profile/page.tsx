import { redirect } from "next/navigation";
import { getProfile, listProfileItems } from "@/lib/profile";
import Link from "next/link";
import { PageContainer, PageHeader } from "@/components/page-container";
import { getGithubLinkState } from "@/lib/github-server";
import { getSession } from "@/lib/session";
import { ITEM_TYPES, type ItemView } from "@/lib/profile-items";
import { BasicsForm } from "./_components/basics-form";
import { ItemSection } from "./_components/item-section";

export const metadata = { title: "Profile · Patheo" };

export default async function ProfilePage() {
  const session = await getSession();
  if (!session?.user?.id) redirect("/login");
  const userId = session.user.id;

  const [profile, items, github] = await Promise.all([
    getProfile(userId),
    listProfileItems(userId),
    getGithubLinkState(userId),
  ]);

  const byType = new Map<string, ItemView[]>();
  for (const item of items) {
    byType.set(item.type, [...(byType.get(item.type) ?? []), item]);
  }

  return (
    <PageContainer width="narrow" className="space-y-8">
      <PageHeader
        title="Profile"
        description={
          <>
            This is the single source of truth. Every tailored CV is built only from
            the entries below: Patheo can pick, order and reword them for a job, but
            it never adds anything that isn&apos;t here.
          </>
        }
      >
        {(github.available || github.linked) && (
          <p className="mt-2 text-sm">
            <Link href="/profile/github" className="underline underline-offset-2">
              Import from GitHub
            </Link>
          </p>
        )}
      </PageHeader>

      <section
        aria-labelledby="section-basics"
        className="rounded-xl border bg-card p-5 text-card-foreground"
      >
        <h2 id="section-basics" className="mb-4 text-base font-semibold">
          Basics
        </h2>
        <BasicsForm
          values={{
            targetRole: profile?.targetRole ?? null,
            seniority: profile?.seniority ?? null,
            yearsOfExperience: profile?.yearsOfExperience ?? null,
            defaultCvLocale: profile?.defaultCvLocale ?? "en",
            phone: profile?.phone ?? null,
            location: profile?.location ?? null,
            linkedinUrl: profile?.linkedinUrl ?? null,
            websiteUrl: profile?.websiteUrl ?? null,
            githubUrl: profile?.githubUrl ?? null,
          }}
        />
      </section>

      {ITEM_TYPES.map((type) => (
        <ItemSection key={type} type={type} items={byType.get(type) ?? []} />
      ))}
    </PageContainer>
  );
}
