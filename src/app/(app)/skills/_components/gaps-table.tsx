import Link from "next/link";
import type { SkillGap } from "@/lib/skills-gap";

export function GapsTable({ gaps }: { gaps: SkillGap[] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[34rem] text-left text-sm">
        <caption className="sr-only">Requirements your profile misses or only partly meets</caption>
        <thead className="text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="py-1.5 pr-3 font-medium">Requirement</th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">Must</th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">Nice</th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">Missing</th>
            <th scope="col" className="py-1.5 pr-3 text-right font-medium">Partial</th>
            <th scope="col" className="py-1.5 font-medium">Applications</th>
          </tr>
        </thead>
        <tbody>
          {gaps.map((g) => (
            <tr key={g.key} className="border-t border-border align-top">
              <th scope="row" className="py-2 pr-3 font-medium [overflow-wrap:anywhere]">{g.label}</th>
              <td className="py-2 pr-3 text-right tabular-nums">{g.mustCount}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{g.niceCount}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{g.missingCount}</td>
              <td className="py-2 pr-3 text-right tabular-nums">{g.partialCount}</td>
              <td className="py-2">
                <ul className="space-y-0.5">
                  {g.applications.map((a) => (
                    <li key={a.id}>
                      <Link href={`/tracker/${a.id}`} className="underline-offset-2 hover:underline">
                        {a.company}, {a.role}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {" "}
                        · {a.importance === "must" ? "must-have" : "nice-to-have"}
                        {a.match === "partial" ? " (partial)" : ""}
                      </span>
                    </li>
                  ))}
                </ul>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
