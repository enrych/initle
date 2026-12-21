import { type ComponentType, type ReactNode, Suspense, lazy, useEffect } from "react";
import { Link, Navigate, Outlet, createBrowserRouter, useRouteError } from "react-router";
import { InviteNotice } from "./components/InviteNotice";
import { Toaster, toast } from "./components/Toasts";
import { Backdrop, Button, Logo, Spinner } from "./components/ui";
import { ROUTES } from "./lib/routes";
import { Home } from "./pages/Home";

/** A page loaded on first visit, from a module's named export. */
function lazyPage<M>(load: () => Promise<M>, name: keyof M) {
  return lazy(() => load().then((module) => ({ default: module[name] as ComponentType })));
}

const RoomPage = lazyPage(() => import("./pages/RoomPage"), "RoomPage");
const StagePage = lazyPage(() => import("./pages/Stage"), "StagePage");
const DailyPage = lazyPage(() => import("./pages/Daily"), "DailyPage");
const SoloPage = lazyPage(() => import("./pages/Solo"), "SoloPage");
const PlayPage = lazyPage(() => import("./pages/Play"), "PlayPage");
const FriendsPage = lazyPage(() => import("./pages/Friends"), "FriendsPage");
const FriendInvitePage = lazyPage(() => import("./pages/Friends"), "FriendInvitePage");
const PrivacyPage = lazyPage(() => import("./pages/Privacy"), "PrivacyPage");

/** Old face-off links land on /play, with a one-time heads-up. */
function FaceoffMoved() {
  useEffect(() => {
    toast("Face-offs are now live rooms with friends");
  }, []);
  return <Navigate to={ROUTES.play} replace />;
}

function Loading() {
  return (
    <main className="flex min-h-dvh items-center justify-center">
      <Spinner className="h-8 w-8" />
    </main>
  );
}

function Layout() {
  return (
    <>
      <Backdrop />
      <Suspense fallback={<Loading />}>
        <Outlet />
      </Suspense>
      <Toaster />
      <InviteNotice />
    </>
  );
}

function CenteredMessage({ children }: { children: ReactNode }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col items-center justify-center gap-5 px-4 text-center">
      <Logo />
      {children}
    </main>
  );
}

function NotFound() {
  return (
    <CenteredMessage>
      <h1 className="font-display text-3xl font-bold">P·N·F</h1>
      <p className="text-muted">Page Not Found. That one was easy.</p>
      <Link to={ROUTES.home}>
        <Button>Home</Button>
      </Link>
    </CenteredMessage>
  );
}

function ErrorPage() {
  const error = useRouteError();
  useEffect(() => {
    console.error("Page crashed", error);
  }, [error]);
  return (
    <CenteredMessage>
      <h1 className="font-display text-2xl font-bold">Something broke</h1>
      <p className="text-muted">Sorry about that. Reloading usually fixes it, and your seat in a room is kept.</p>
      <Button onClick={() => location.reload()}>Reload</Button>
    </CenteredMessage>
  );
}

export const router = createBrowserRouter([
  {
    element: <Layout />,
    errorElement: <ErrorPage />,
    children: [
      { path: ROUTES.home, element: <Home /> },
      { path: ROUTES.room, element: <RoomPage /> },
      { path: ROUTES.stage, element: <StagePage /> },
      { path: ROUTES.daily, element: <DailyPage /> },
      { path: ROUTES.solo, element: <SoloPage /> },
      { path: ROUTES.privacy, element: <PrivacyPage /> },
      { path: ROUTES.play, element: <PlayPage /> },
      { path: ROUTES.friends, element: <FriendsPage /> },
      { path: ROUTES.friendInvite, element: <FriendInvitePage /> },
      { path: ROUTES.faceoff, element: <FaceoffMoved /> },
      { path: ROUTES.faceoffGame, element: <FaceoffMoved /> },
      { path: "*", element: <NotFound /> },
    ],
  },
]);
