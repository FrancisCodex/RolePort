"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

type Section = { id: string; title: string; level: number };

// Below the sticky header (3.5rem) plus the headings' scroll margin, so the section you jumped to
// counts as the one you're reading.
const READING_LINE_PX = 96;

/**
 * The docs page's "On this page" list, with the section you're reading in bold. That's the last
 * heading above a line near the top of the window; at the very bottom it's the last section,
 * which may be too short to reach the line.
 */
export function OnThisPage({ sections }: { sections: Section[] }) {
  const [current, setCurrent] = useState<string | null>(sections[0]?.id ?? null);

  useEffect(() => {
    let frame = 0;
    const update = () => {
      frame = 0;
      const headings = sections.map((s) => document.getElementById(s.id)).filter((h): h is HTMLElement => h !== null);
      if (headings.length === 0) return;
      const atBottom = window.innerHeight + window.scrollY >= document.documentElement.scrollHeight - 2;
      let active = headings[0];
      for (const h of headings) if (h.getBoundingClientRect().top <= READING_LINE_PX) active = h;
      setCurrent(atBottom ? headings[headings.length - 1].id : active.id);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(update);
    };
    update();
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [sections]);

  return (
    <ul className="flex flex-col gap-1.5 border-l border-border">
      {sections.map((s) => {
        const reading = s.id === current;
        return (
          <li key={s.id}>
            <a
              href={`#${s.id}`}
              aria-current={reading ? "location" : undefined}
              className={cn(
                "-ml-px block border-l-2 text-[13px] transition-colors",
                s.level === 2 ? "pl-3" : "pl-6",
                reading ? "border-brand font-semibold text-fg" : "border-transparent text-muted hover:text-fg",
              )}
            >
              {s.title}
            </a>
          </li>
        );
      })}
    </ul>
  );
}
