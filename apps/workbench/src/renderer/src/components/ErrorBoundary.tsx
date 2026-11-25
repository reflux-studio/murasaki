import { AlertTriangleIcon, RotateCcwIcon } from "lucide-react";
import { Component, type ErrorInfo, type ReactNode } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { tCurrent } from "@/i18n/core";

interface ErrorBoundaryProps {
  children: ReactNode;
  resetKey?: unknown;
  title?: string;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Prevents localized preview or view rendering failures from blanking the whole Workbench UI.
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  componentDidUpdate(prevProps: ErrorBoundaryProps): void {
    if (this.state.error && prevProps.resetKey !== this.props.resetKey) {
      this.setState({ error: null });
    }
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error("Workbench view error boundary caught:", error, info.componentStack);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="flex h-full items-center justify-center p-6">
          <div className="flex w-full max-w-lg flex-col gap-3">
            <Alert variant="destructive">
              <AlertTriangleIcon />
              <AlertTitle>{this.props.title ?? tCurrent("errorBoundary.defaultTitle")}</AlertTitle>
              <AlertDescription className="flex flex-col gap-3">
                <p className="font-mono text-xs break-words">{this.state.error.message}</p>
                <div>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => this.setState({ error: null })}
                  >
                    <RotateCcwIcon data-icon="inline-start" />{" "}
                    {tCurrent("errorBoundary.reloadView")}
                  </Button>
                </div>
              </AlertDescription>
            </Alert>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
