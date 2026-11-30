import { createContext, useContext, useMemo } from "react";
import { PublicKey } from "@solana/web3.js";
import type { AppConfig } from "./api";

export interface ResolvedConfig extends AppConfig {
  programPk: PublicKey | null;
  ammPk: PublicKey;
}

const Ctx = createContext<ResolvedConfig | null>(null);

export function ConfigProvider({ config, children }: { config: AppConfig; children: React.ReactNode }) {
  const value = useMemo<ResolvedConfig>(() => {
    let programPk: PublicKey | null = null;
    try {
      programPk = config.programId ? new PublicKey(config.programId) : null;
    } catch {
      programPk = null;
    }
    return { ...config, programPk, ammPk: new PublicKey(config.ammProgramId || "AMXwyCL9aEBrbEWdMEi1ro89VCwPhNrQPdeRkGCf9n8E") };
  }, [config]);
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useConfig(): ResolvedConfig {
  const c = useContext(Ctx);
  if (!c) throw new Error("config not loaded");
  return c;
}
