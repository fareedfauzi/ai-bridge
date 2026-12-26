const color = name => `hsl(var(--${name}) / <alpha-value>)`;

export default {
  darkMode: "class",
  content: ["./index.html", "./src/**/*.tsx"],
  theme: {
    extend: {
      colors: {
        background: color("background"), foreground: color("foreground"), border: color("border"), input: color("input"),
        ring: color("ring"), sidebar: color("sidebar"), warning: color("warning"), success: color("success"),
        primary: { DEFAULT: color("primary"), foreground: color("primary-foreground") },
        muted: { DEFAULT: color("muted"), foreground: color("muted-foreground") },
        accent: { DEFAULT: color("accent"), foreground: color("foreground") },
        popover: { DEFAULT: color("popover"), foreground: color("foreground") },
        destructive: color("destructive"),
      },
      fontFamily: { sans: ['"Plus Jakarta Sans"', "sans-serif"], mono: ['"JetBrains Mono"', "monospace"] },
      fontSize: { xs: ["11.5px", "16px"], sm: ["13px", "19px"], base: ["14px", "21px"], lg: ["16px", "23px"] },
    },
  },
};
