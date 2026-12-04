import "@fontsource/atkinson-hyperlegible/400.css";
import "@fontsource/atkinson-hyperlegible/700.css";
import "@fontsource/permanent-marker/400.css";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import { LiveProvider } from "./data.tsx";
import { Landing } from "./landing/Landing.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <LiveProvider>
      <Landing />
    </LiveProvider>
  </StrictMode>,
);
