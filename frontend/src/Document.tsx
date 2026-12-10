import type { ParentProps } from "solid-js";
import { getRequestEvent, httpHeader, HydrationScript } from "@solidjs/web";
import { themeCookie, themeFromCookies } from "~/lib/theme";

// The HTML shell. Start mode renders <Document><App /></Document> on the server
// and injects the client entry and the styles into <head>.
export default function Document(props: ParentProps) {
  // The server renders the saved theme, so the first paint is right with no
  // script. System Theme renders no data-theme, and CSS follows the device
  // (ADR-0033).
  const theme = themeFromCookies(getRequestEvent()?.request.headers.get("cookie"));
  // Each full page load renews a valid cookie, so the saved theme lasts one
  // year after the last load. The page streams, and the headers go out with
  // the shell. The shell renders first; code after a Loading boundary
  // resolves is too late for a header.
  if (theme) httpHeader("Set-Cookie", themeCookie(theme), { append: true });
  return (
    <html lang="en" data-theme={theme === "system" ? undefined : theme}>
      <head>
        <meta charset="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <link rel="icon" href="/favicon.ico" />
        <HydrationScript />
      </head>
      <body>{props.children}</body>
    </html>
  );
}
