import { Link } from "react-router";
import { Button, Card, Logo } from "../../shared/ui/ui";

/** What Initle is, and where its names come from: the credit Wikidata asks for. */
export function AboutPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-5 px-4 py-8">
      <Link to="/" className="self-center">
        <Logo />
      </Link>
      <Card className="space-y-4 text-left leading-relaxed">
        <h1 className="font-display text-3xl font-bold">About</h1>
        <p>Initle is a free word game: name as many proper names as you can for the initials. Play the Daily, Solo, or a room with friends.</p>

        <h2 className="font-display text-xl">Where the names come from</h2>
        <p>
          The names come from{" "}
          <a className="underline" href="https://www.wikidata.org" target="_blank" rel="noreferrer">
            Wikidata
          </a>{" "}
          (CC0).
        </p>
      </Card>
      <Link to="/" className="self-center">
        <Button>Back to the game</Button>
      </Link>
    </main>
  );
}
