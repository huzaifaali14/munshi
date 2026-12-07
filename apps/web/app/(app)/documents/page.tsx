import { FileText, Upload } from "lucide-react";
import { documentListSchema } from "@munshi/contracts";
import { apiGet } from "../../../lib/api";
import { FormDialog } from "../../../components/dialog";
import { SearchBar } from "../../../components/search-bar";
import { EmptyState, List, PageHeader } from "../../../components/ui";
import { DocumentRow } from "./document-row";
import { UploadForm } from "./upload-form";

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = (await searchParams).q?.trim();
  const docs = await apiGet(`/documents${q ? `?q=${encodeURIComponent(q)}` : ""}`, documentListSchema);

  return (
    <main className="space-y-6">
      <PageHeader
        title="Documents"
        description="Private to you. Ask for one on WhatsApp and Munshi sends it back."
        actions={
          <FormDialog label="Upload" title="Upload document" description="PDF, Word, Excel, PowerPoint, text or photo, up to 10 MB." icon={<Upload aria-hidden="true" />}>
            <UploadForm />
          </FormDialog>
        }
      />
      <SearchBar q={q} placeholder="Search documents" />
      {docs.length === 0 ? (
        <EmptyState icon={FileText} title={q ? "No matching documents" : "No documents yet"}>
          {q ? "Try another word." : "Upload a PDF or image, or send one to Munshi on WhatsApp."}
        </EmptyState>
      ) : (
        <List>
          {docs.map((d) => (
            <li key={d.id}>
              <DocumentRow doc={d} />
            </li>
          ))}
        </List>
      )}
    </main>
  );
}
