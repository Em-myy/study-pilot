"use client";

import { useEffect } from "react";
import Link from "next/link";
import { AlertTriangle, LayoutDashboard, RotateCcw } from "lucide-react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "cn";

const MainError = ({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) => {
  useEffect(() => {
    console.error("StudyPilot route error:", error);
  }, [error]);

  const showDetails = process.env.NODE_ENV === "development";

  return (
    <div className="flex min-h-[60vh] items-center justify-center p-4">
      <Card className="w-full max-w-lg">
        <CardHeader className="text-center">
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-destructive/10 text-destructive">
            <AlertTriangle className="h-6 w-6" />
          </div>
          <CardTitle className="text-xl">Something went wrong</CardTitle>
          <CardDescription>
            We hit an unexpected error while loading this page. Your saved study
            data is safe.
          </CardDescription>
        </CardHeader>

        <CardContent className="space-y-4">
          {(showDetails || error.digest) && (
            <div className="rounded-lg border bg-muted/40 p-3 text-xs text-muted-foreground">
              {showDetails && (
                <p className="wrap-break-word font-mono text-foreground">
                  {error.message}
                </p>
              )}
              {error.digest && (
                <p className={showDetails ? "mt-1.5 font-mono" : "font-mono"}>
                  Error ID: {error.digest}
                </p>
              )}
            </div>
          )}

          <div className="flex flex-col justify-center gap-2 sm:flex-row">
            <Button onClick={reset}>
              <RotateCcw className="mr-1.5 h-4 w-4" />
              Try Again
            </Button>

            <Link
              href="/dashboard"
              className={cn(buttonVariants({ variant: "outline" }))}
            >
              <LayoutDashboard className="mr-1.5 h-4 w-4" />
              Back to Dashboard
            </Link>
          </div>
        </CardContent>
      </Card>
    </div>
  );
};

export default MainError;
