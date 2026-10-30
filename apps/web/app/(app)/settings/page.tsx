import { whatsappStatusSchema } from "@munshi/contracts";
import { API, apiGet } from "../../../lib/api";
import { AccountCard } from "./account-card";
import { WhatsappCard } from "./whatsapp-card";

export default async function SettingsPage() {
  const status = await apiGet("/whatsapp/status", whatsappStatusSchema);

  return (
    <main className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
      <WhatsappCard initial={status} apiUrl={API} />
      <AccountCard />
    </main>
  );
}
