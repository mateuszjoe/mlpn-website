import React from "react";
import ReactDOM from "react-dom/client";
import App from "./App";
import { AuthProvider } from "./contexts/AuthContext";
import { MemberProvider } from "./contexts/MemberContext";
import "./styles.css";
import "./remaster.css";

const rootElement = document.getElementById("root")!;
const root = ReactDOM.createRoot(rootElement);

if (process.env.NODE_ENV === 'production' && process.env.REACT_APP_REVIEW_PREVIEW !== 'true'
  && 'serviceWorker' in navigator && window.isSecureContext) {
  const install = () => navigator.serviceWorker.register('/mlpn-sw.js', { scope: '/', updateViaCache: 'none' })
    .catch(() => { /* Online use does not depend on offline support. */ });
  if (document.readyState === 'complete') install();
  else window.addEventListener('load', install, { once: true });
}

root.render(
  <React.StrictMode>
    <AuthProvider>
      <MemberProvider><App /></MemberProvider>
    </AuthProvider>
  </React.StrictMode>
);
