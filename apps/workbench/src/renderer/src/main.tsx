import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import "./index.css";
import { App } from "@/App";
import { ErrorBoundary } from "@/components/ErrorBoundary";
import { tCurrent } from "@/i18n/core";

const rootEl = document.getElementById("root");
if (rootEl) {
  createRoot(rootEl).render(
    <StrictMode>
      <ErrorBoundary title={tCurrent("errorBoundary.crashRecovery")}>
        <App />
      </ErrorBoundary>
    </StrictMode>,
  );
}
