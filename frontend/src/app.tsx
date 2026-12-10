import { Loading, onSettled } from "solid-js";
import { Router } from "~/router";
import { ROUTE_CONTENT_ID } from "~/lib/routeContent";
import { AuthProvider } from "~/components/AuthContext";
import { DraftGuardProvider } from "~/components/DraftGuardContext";
import { NewPostProvider } from "~/components/NewPostContext";
import Nav from "~/components/Nav";
import Footer from "~/components/Footer";
import "./app.css";

export default function App() {
  // The hydration marker: e2e `waitForHydration` waits for it, so clicks reach
  // live handlers. `onSettled` runs only in the browser, after hydration.
  onSettled(() => {
    document.documentElement.dataset.hydrated = "";
  });

  return (
    <Router>
      {(props) => (
        <AuthProvider>
          <DraftGuardProvider>
            <NewPostProvider>
              <Nav />
              {/* The route content: a Site menu link choice gives focus to its
                  first item (#248). `contents` adds no box, so the layout is
                  the same. */}
              <div id={ROUTE_CONTENT_ID} class="contents">
                <Loading>{props.children}</Loading>
              </div>
              <Footer />
            </NewPostProvider>
          </DraftGuardProvider>
        </AuthProvider>
      )}
    </Router>
  );
}
