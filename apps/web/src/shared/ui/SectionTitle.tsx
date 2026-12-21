import type { ReactNode } from "react";

export function SectionTitle({ children, sub }: { children: ReactNode; sub?: ReactNode }) {
  return (
    <div className="mb-4 text-center">
      <h1 className="text-4xl text-shadow-hard">{children}</h1>
      {sub && <p className="mt-1 font-bold text-muted">{sub}</p>}
    </div>
  );
}
