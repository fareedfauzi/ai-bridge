import type { ReactNode } from "react";
import type { Preferences } from "../app";
import { Select } from "../components/ui/select";
import { ToggleGroup } from "../components/ui/toggle-group";

function Row({ title, text, children }: { title: string; text: string; children: ReactNode }) {
  return <div className="flex items-center justify-between gap-6 border-b py-3.5">
    <div className="min-w-0"><h2 className="text-sm font-medium">{title}</h2><p className="text-sm text-muted-foreground">{text}</p></div>
    <div className="shrink-0">{children}</div>
  </div>;
}

export function Settings({ preferences, onChange, directory }: {
  preferences: Preferences; onChange: (values: Partial<Preferences>) => void; directory: string;
}) {
  return <div className="h-full overflow-y-auto px-4 py-1"><div className="max-w-3xl">
    <Row title="Theme" text="System follows your system setting.">
      <ToggleGroup label="Theme" className="w-60" value={preferences.theme} onChange={theme => onChange({ theme: theme as Preferences["theme"] })}
        options={[{ value: "system", label: "System" }, { value: "light", label: "Light" }, { value: "dark", label: "Dark" }]} />
    </Row>
    <Row title="Handover size" text="Older details are left out first. Your own instructions are always kept in full.">
      <Select label="Handover size" className="w-60" value={String(preferences.maxChars)} onChange={value => onChange({ maxChars: Number(value) })}
        options={[[20_000, "Small"], [50_000, "Standard"], [100_000, "Large"], [200_000, "Very large"]].map(([size, name]) =>
          ({ value: String(size), label: `${name}, up to ${(Number(size) / 4).toLocaleString("en")} tokens` }))} />
    </Row>
    <div className="border-b py-3.5">
      <h2 className="text-sm font-medium">Where handovers are stored</h2>
      <p className="text-sm text-muted-foreground">They can contain source code and private conversation text. They stay until you delete them.</p>
      <p className="mt-1.5 select-text break-all font-mono text-xs">{directory}</p>
    </div>
    <div className="py-3.5">
      <h2 className="text-sm font-medium">Accounts, models and permissions</h2>
      <p className="text-sm text-muted-foreground">Each application keeps its own. AI Bridge does not read or change them, and it makes no network requests itself.</p>
    </div>
  </div></div>;
}
