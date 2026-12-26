import type { ReactNode } from "react";
import { Link } from "react-router";
import { ROUTES } from "../routing/routes";
import { Button, Logo } from "./ui";

/** A mode's page before its game is built: what is coming, and the way back home. */
export function ComingSoon({ title, children }: { title: string; children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-5 px-4 text-center">
      <Link to={ROUTES.home} aria-label="Home">
        <Logo />
      </Link>
      <h1 className="font-display text-3xl">{title}</h1>
      <p className="text-muted">{children}</p>
      <Link to={ROUTES.home}>
        <Button>Home</Button>
      </Link>
    </main>
  );
}
