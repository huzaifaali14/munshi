"use client";

import { Alert, Button } from "../../components/ui";

export default function AppError() {
  return (
    <main>
      <Alert tone="danger" title="This page couldn't load" action={<Button size="sm" onClick={() => window.location.reload()}>Try again</Button>}>
        Munshi&apos;s server didn&apos;t answer as expected. Please try again.
      </Alert>
    </main>
  );
}
