"use client";

import { Mark } from "../components/brand";
import { Alert, Button } from "../components/ui";

/** Shown when even the signed-in layout can't load, for example while the API is down. */
export default function RootError() {
  return (
    <main className="mx-auto flex min-h-[70vh] max-w-md flex-col justify-center gap-5 px-4">
      <Mark className="size-10" />
      <Alert
        tone="danger"
        title="Munshi can't load right now"
        action={
          <Button size="sm" onClick={() => window.location.reload()}>
            Try again
          </Button>
        }
      >
        The server didn&apos;t answer. Please try again in a few minutes.
      </Alert>
    </main>
  );
}
