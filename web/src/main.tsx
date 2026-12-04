import "@fontsource-variable/archivo/wdth.css";
import "@fontsource/permanent-marker/400.css";
import "./styles.css";

import { lazy, StrictMode, Suspense, useEffect } from "react";
import { createRoot } from "react-dom/client";

import { LiveProvider } from "./data.tsx";
import { Landing } from "./landing/Landing.tsx";
import { usePath } from "./router.tsx";
import { startVisitCount } from "./visits.ts";

const loadApp = () => import("./app/AppRoot.tsx");
const AppRoot = lazy(loadApp);
const PlayRoot = lazy(() => import("./play/PlayRoot.tsx"));

/**
 * "/" is the game (ADR-0009), and "/play" with it; "/classic" is the landing page; "/app/..." the classic app.
 * Any other path shows the landing page.
 */
function Root() {
  const { path } = usePath();
  const inApp = path === "/app" || path.startsWith("/app/");
  const inPlay = path === "/" || path === "/play";
  useEffect(() => {
    if (inApp || inPlay) return;
    document.title = "Nametag: every swap wears a name tag";
    // Fetch the app's code while the visitor reads, so "Launch app" opens at once.
    const idle = window.requestIdleCallback ?? ((f: () => void) => setTimeout(f, 1500));
    idle(() => void loadApp());
  }, [inApp, inPlay]);
  if (inPlay)
    return (
      <Suspense
        fallback={
          <div className="game-loading" aria-busy="true">
            <p>Opening the town gate…</p>
          </div>
        }
      >
        <PlayRoot />
      </Suspense>
    );
  if (!inApp) return <Landing />;
  return (
    <Suspense fallback={<div className="app-loading" aria-busy="true" />}>
      <AppRoot path={path} />
    </Suspense>
  );
}

startVisitCount();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LiveProvider>
      <Root />
    </LiveProvider>
  </StrictMode>,
);
