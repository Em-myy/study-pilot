import Link from "next/link";
import { CalendarClock, Compass, LayoutDashboard } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { cn } from "cn";

const NotFound = () => {
  return (
    <div className="flex min-h-screen items-center justify-center bg-background p-4">
      <Card className="w-full max-w-md text-center">
        <CardHeader>
          <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-full bg-muted text-muted-foreground">
            <Compass className="h-6 w-6" />
          </div>
          <p className="text-sm font-semibold tracking-wider text-muted-foreground uppercase">
            404 · Not Found
          </p>
          <CardTitle className="mt-1 text-2xl">Page not found</CardTitle>
          <CardDescription>
            The page you are looking for doesn&apos;t exist or may have moved.
          </CardDescription>
        </CardHeader>

        <CardContent className="flex flex-col justify-center gap-2 sm:flex-row">
          <Link href="/dashboard" className={cn(buttonVariants())}>
            <LayoutDashboard className="mr-1.5 h-4 w-4" />
            Dashboard
          </Link>

          <Link
            href="/planner"
            className={cn(buttonVariants({ variant: "outline" }))}
          >
            <CalendarClock className="mr-1.5 h-4 w-4" />
            Planner
          </Link>
        </CardContent>
      </Card>
    </div>
  );
};

export default NotFound;
