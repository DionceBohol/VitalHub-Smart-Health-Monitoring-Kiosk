import { createRoot } from "react-dom/client";
import App from "./app/App.tsx";
import "./styles/index.css";
import { migratePatientIdentityStorage } from "./app/lib/patientIdentityMigration";

for (const storage of [localStorage, sessionStorage]) {
  migratePatientIdentityStorage(storage);
}

createRoot(document.getElementById("root")!).render(<App />);
