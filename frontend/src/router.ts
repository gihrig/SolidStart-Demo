import { pageRoutes } from "virtual:file-routes";
import { createRouter } from "@solidjs/router";
import { fileRoutes } from "@solidjs/router/fs";

// The one router of the app: the page routes under src/routes. The client and
// the server render the same instance; on the server it reads the request URL.
export const Router = createRouter({ routes: fileRoutes(pageRoutes) });
