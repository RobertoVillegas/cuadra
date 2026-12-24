import "@fontsource-variable/jetbrains-mono";
import "@fontsource-variable/onest";
import "@fontsource-variable/syne";
import "./styles/app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./app/app.tsx";

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
