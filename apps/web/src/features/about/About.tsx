import { Link } from "react-router";
import { Button, Card, Logo } from "../../shared/ui/ui";
import tmdbLogo from "./tmdb-logo.svg";

/** What Initle is, and where its titles come from: the credits Wikidata asks for, and TMDB's terms require. */
export function AboutPage() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-2xl flex-col gap-5 px-4 py-8">
      <Link to="/" className="self-center">
        <Logo />
      </Link>
      <Card className="space-y-4 text-left leading-relaxed">
        <h1 className="font-display text-3xl font-bold">About</h1>
        <p>Initle is a free word game: guess the title from its initials. Play the Daily, Solo, or a room with friends.</p>

        <h2 className="font-display text-xl">Where the titles come from</h2>
        <p>
          Films, series, songs and books come from{" "}
          <a className="underline" href="https://www.wikidata.org" target="_blank" rel="noreferrer">
            Wikidata
          </a>{" "}
          (CC0). Hindi films come from{" "}
          <a className="underline" href="https://www.themoviedb.org" target="_blank" rel="noreferrer">
            TMDB
          </a>
          .
        </p>
        <a href="https://www.themoviedb.org" target="_blank" rel="noreferrer" className="inline-block">
          <img src={tmdbLogo} alt="TMDB" className="h-4" />
        </a>
        <p className="text-sm text-muted">This website uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.</p>
      </Card>
      <Link to="/" className="self-center">
        <Button>Back to the game</Button>
      </Link>
    </main>
  );
}
