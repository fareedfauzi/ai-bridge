import { ProviderIcon } from "../components/icons";
import { Badge } from "../components/ui/badge";
import { PROVIDER_NAMES, PROVIDERS, surfaceLabel, type Capability } from "../lib";

function Delivery({ item }: { item: Capability }) {
  if (!item.destination_available) return <Badge>Not available</Badge>;
  return item.handover === "automated" ? <Badge variant="success">Automatic</Badge>
    : item.handover === "assisted" ? <Badge variant="warning">Assisted</Badge> : <Badge>Not supported</Badge>;
}

export function Providers({ capabilities }: { capabilities: Capability[] }) {
  return <div className="h-full overflow-y-auto px-4 py-3">
    <table className="w-full table-fixed text-left text-sm">
      <caption className="pb-3 text-left text-sm text-muted-foreground">
        Automatic: the application starts with the handover. Assisted: the application opens and you send the prompt yourself.
      </caption>
      <thead><tr className="border-b text-xs text-muted-foreground [&>th]:pb-1.5 [&>th]:font-medium">
        <th scope="col" className="w-40">Application</th><th scope="col" className="w-32">Installed</th><th scope="col" className="w-24">Sessions</th><th scope="col" className="w-28">Receives</th><th scope="col">Good to know</th>
      </tr></thead>
      {PROVIDERS.map(provider => <tbody key={provider} className="border-b">
        <tr><th scope="rowgroup" colSpan={5} className="pb-1 pt-3 font-medium"><span className="flex items-center gap-2"><ProviderIcon provider={provider} />{PROVIDER_NAMES[provider]}</span></th></tr>
        {capabilities.filter(c => c.provider === provider).map(item => <tr key={item.surface} className="align-top [&>td]:py-1.5 [&>td]:pr-3">
          <th scope="row" className="py-1.5 pl-6 font-normal">{surfaceLabel(item.surface)}</th>
          <td>{item.installed ? <>Yes{item.version && <span className="ml-1.5 font-mono text-xs text-muted-foreground">{item.version}</span>}</> : <span className="text-muted-foreground">Not found</span>}</td>
          <td className="tabular-nums">{item.sessions.toLocaleString("en")}</td>
          <td><Delivery item={item} /></td>
          <td className="text-muted-foreground">{item.limitation}</td>
        </tr>)}
      </tbody>)}
    </table>
    <p className="py-3 text-xs text-muted-foreground">OpenCode does not record which application a session came from, so its sessions count for both.</p>
  </div>;
}
