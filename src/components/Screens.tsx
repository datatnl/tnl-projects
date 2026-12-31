import Link from "next/link";

const SCREENS = [
  { key: "projects", label: "Projects", href: "/" },
  { key: "finance", label: "Finance", href: "/finance" },
  { key: "deals", label: "Deals", href: "/deals" },
] as const;

/** The switch between the app's screens. It sits in the top bar of each one. */
export default function Screens({ current }: { current: "projects" | "finance" | "deals" }) {
  return (
    <nav className="screens" aria-label="Screens">
      {SCREENS.map((s) => (
        <Link key={s.key} href={s.href} aria-current={current === s.key ? "page" : undefined} prefetch={false}>
          {s.label}
        </Link>
      ))}
    </nav>
  );
}
