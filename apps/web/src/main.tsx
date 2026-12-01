import "./polyfill";
import "./index.css";
import "@solana/wallet-adapter-react-ui/styles.css";
import { StrictMode, useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import { BrowserRouter, Route, Routes } from "react-router-dom";
import { ConnectionProvider, WalletProvider } from "@solana/wallet-adapter-react";
import { WalletModalProvider } from "@solana/wallet-adapter-react-ui";
import { api, type AppConfig } from "./api";
import { ConfigProvider } from "./config";
import { ThemeProvider } from "./theme";
import { defaultRpc, rpcUrlError, useSettings } from "./settings";
import { Layout } from "./components/Layout";
import { Home } from "./pages/Home";
import { Create } from "./pages/Create";
import { TokenPage } from "./pages/Token";
import { Proofs } from "./pages/Proofs";

const FALLBACK: AppConfig = {
  cluster: "devnet",
  programId: "",
  ammProgramId: "AMXwyCL9aEBrbEWdMEi1ro89VCwPhNrQPdeRkGCf9n8E",
  buildSha256: null,
  githubUrl: null,
};

function Root() {
  const [config, setConfig] = useState<AppConfig | null>(null);
  const [error, setError] = useState<string | null>(null);
  const settings = useSettings();
  useEffect(() => {
    api.config().then(setConfig, (e) => {
      setError(String(e?.message ?? e));
      setConfig(FALLBACK);
    });
  }, []);
  if (!config) {
    return <div className="flex min-h-screen items-center justify-center text-muted">Loading…</div>;
  }
  // a custom RPC from the settings menu, else our proxy
  const endpoint = settings.rpc && !rpcUrlError(settings.rpc) ? settings.rpc : defaultRpc();
  return (
    <ThemeProvider>
    <ConfigProvider config={config}>
      <ConnectionProvider endpoint={endpoint} config={{ commitment: "confirmed", disableRetryOnRateLimit: false }}>
        <WalletProvider wallets={[]} autoConnect localStorageKey="sorryless.wallet">
          <WalletModalProvider>
            <BrowserRouter>
              <Routes>
                <Route element={<Layout configError={error} />}>
                  <Route index element={<Home />} />
                  <Route path="create" element={<Create />} />
                  <Route path="t/:mint" element={<TokenPage />} />
                  <Route path="proofs" element={<Proofs />} />
                  <Route path="*" element={<div className="py-24 text-center text-muted">Page not found.</div>} />
                </Route>
              </Routes>
            </BrowserRouter>
          </WalletModalProvider>
        </WalletProvider>
      </ConnectionProvider>
    </ConfigProvider>
    </ThemeProvider>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Root />
  </StrictMode>,
);
