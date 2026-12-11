import "@fontsource-variable/unbounded";
import "@fontsource-variable/onest";
import { createRoot } from "react-dom/client";
import App from "./App";
import { installAuthFetch } from "@/lib/auth";
import "./index.css";

installAuthFetch();

createRoot(document.getElementById("root")!).render(<App />);
