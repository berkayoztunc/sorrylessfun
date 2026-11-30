import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from "react";

export type Theme = "blue" | "night";
const KEY = "sorryless:theme";

function initial(): Theme {
  try {
    const t = localStorage.getItem(KEY);
    if (t === "blue" || t === "night") return t;
  } catch {}
  return "blue";
}

const Ctx = createContext<{ theme: Theme; toggle: () => void }>({ theme: "blue", toggle: () => {} });

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(initial);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "blue" ? "#0002fd" : "#03042a");
    try {
      localStorage.setItem(KEY, theme);
    } catch {}
  }, [theme]);
  const toggle = useCallback(() => setTheme((t) => (t === "blue" ? "night" : "blue")), []);
  return <Ctx.Provider value={{ theme, toggle }}>{children}</Ctx.Provider>;
}

export const useTheme = () => useContext(Ctx);

/** The current value of a theme colour variable, e.g. `cssVar("--accent")`. */
export function cssVar(name: string): string {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
}
