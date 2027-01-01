import "@fontsource-variable/onest";
import "@fontsource-variable/syne";
import "./styles/app.css";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { Calculator } from "./app/calculator.tsx";

const root = document.getElementById("root");
if (!root) {
  throw new Error("iva-7/index.html has no #root");
}
createRoot(root).render(
  <StrictMode>
    <Calculator />
  </StrictMode>,
);
