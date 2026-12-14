"use client";

import * as React from "react";
import { ThemeProvider as NextThemesProvider } from "next-themes";

/**
 * Root theme provider (next-themes). Mounted in the server root layout so the
 * `dark`/`light` class on <html> is controlled by the user's choice (dark /
 * light / system) instead of being hardcoded. Required for the ThemeToggle.
 */
export function ThemeProvider({
  children,
  ...props
}: React.ComponentProps<typeof NextThemesProvider>) {
  return <NextThemesProvider {...props}>{children}</NextThemesProvider>;
}
