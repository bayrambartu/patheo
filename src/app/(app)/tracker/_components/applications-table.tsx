import { ExternalLink } from "lucide-react";
import Link from "next/link";
import type { TrackerApplication } from "@/lib/applications";
import { dayIn } from "@/lib/time-zone";
import { formatDay } from "@/lib/tracker";
import { FavoriteButton } from "./favorite-button";
import { StatusBadge } from "./status-badge";

export function ApplicationsTable({
  apps,
  timeZone,
}: {
  apps: TrackerApplication[];
  /** The viewer's IANA zone, for the day a record was added. */
  timeZone: string;
}) {
  const now = new Date();
  // `relative` keeps the sr-only header text inside the scroller; without it that
  // text escapes the clipping and widens the whole page on phones.
  return (
    <div className="relative overflow-x-auto rounded-xl border bg-card text-card-foreground">
      <table className="w-full text-left text-sm">
        <caption className="sr-only">Your applications</caption>
        <thead className="border-b text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium whitespace-nowrap">Date</th>
            <th scope="col" className="px-2 py-2.5 font-medium">Company</th>
            <th scope="col" className="hidden px-2 py-2.5 font-medium sm:table-cell">Role</th>
            <th scope="col" className="px-2 py-2.5 font-medium">Status</th>
            <th scope="col" className="hidden px-2 py-2.5 font-medium sm:table-cell">Fit</th>
            <th scope="col" className="hidden px-2 py-2.5 font-medium md:table-cell">Source</th>
            <th scope="col" className="w-12 px-2 py-2.5">
              <span className="sr-only">Favorite</span>
            </th>
          </tr>
        </thead>
        <tbody>
          {apps.map((a) => {
            const day = a.appliedAt ?? dayIn(timeZone, a.createdAt);
            return (
              <tr key={a.id} className="border-b last:border-0 hover:bg-muted/40">
                <td className="px-4 py-2.5 whitespace-nowrap text-muted-foreground tabular-nums">
                  {formatDay(day, now)}
                </td>
                <td className="px-2 py-2.5 font-medium">
                  <span className="inline-flex items-center gap-1.5">
                    <Link href={`/tracker/${a.id}`} className="hover:underline">
                      {a.company}
                    </Link>
                    {a.jobUrl && (
                      <a
                        href={a.jobUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        aria-label={`Open the posting for ${a.company}`}
                        className="text-muted-foreground hover:text-foreground"
                      >
                        <ExternalLink className="size-3.5" />
                      </a>
                    )}
                  </span>
                  {/* phones: the Role column is hidden, so the role rides under the company */}
                  <span className="block text-xs font-normal text-muted-foreground sm:hidden">
                    {a.role}
                  </span>
                </td>
                <td className="hidden px-2 py-2.5 sm:table-cell">{a.role}</td>
                <td className="px-2 py-2.5">
                  <StatusBadge status={a.status} />
                </td>
                <td className="hidden px-2 py-2.5 tabular-nums sm:table-cell">
                  {a.fitScore === null ? (
                    <span className="text-muted-foreground" title="Not analysed yet">—</span>
                  ) : (
                    `${a.fitScore}%`
                  )}
                </td>
                <td className="hidden px-2 py-2.5 text-muted-foreground md:table-cell">
                  {a.source}
                </td>
                <td className="px-2 py-1">
                  <FavoriteButton id={a.id} favorite={a.favorite} label={a.company} />
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
