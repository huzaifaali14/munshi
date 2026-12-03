import { whatsappStatusSchema } from "@munshi/contracts";
import { PageHeader } from "../../../components/ui";
import { API, apiGet } from "../../../lib/api";
import { AccountCard } from "./account-card";
import { WhatsappCard } from "./whatsapp-card";

export default async function SettingsPage() {
  const status = await apiGet("/whatsapp/status", whatsappStatusSchema);

  return (
    <main className="max-w-2xl space-y-6">
      <PageHeader title="Settings" />
      <WhatsappCard initial={status} apiUrl={API} />
      <AccountCard />
    </main>
  );
}
