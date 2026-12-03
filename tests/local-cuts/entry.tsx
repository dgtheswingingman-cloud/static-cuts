import { createRoot } from "react-dom/client";
import { AuthProvider } from "../../app/AuthProvider";
import { AdminViewProvider } from "../../app/AdminViewContext";
import Page from "../../app/local/page";
createRoot(document.getElementById("root")!).render(<AuthProvider><AdminViewProvider><Page /></AdminViewProvider></AuthProvider>);
