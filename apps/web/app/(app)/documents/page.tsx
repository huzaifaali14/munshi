import { documentListSchema } from "@munshi/contracts";
import { apiGet } from "../../../lib/api";
import { inputCls, primaryBtn } from "../../../lib/styles";
import { DocumentRow } from "./document-row";
import { UploadForm } from "./upload-form";

export default async function DocumentsPage({ searchParams }: { searchParams: Promise<{ q?: string }> }) {
  const q = (await searchParams).q?.trim();
  const docs = await apiGet(`/documents${q ? `?q=${encodeURIComponent(q)}` : ""}`, documentListSchema);

  return (
    <main className="space-y-5">
      <h1 className="text-2xl font-semibold tracking-tight">Documents</h1>
      <UploadForm />
      <form method="get" className="flex gap-2">
        <input name="q" defaultValue={q} placeholder="Search documents" className={inputCls} />
        <button className={primaryBtn}>Search</button>
      </form>
      {docs.length === 0 ? (
        <p className="rounded-md border border-dashed border-stone-300 px-4 py-10 text-center text-sm text-stone-600">
          {q ? "No documents match." : "No documents yet. Upload a PDF or image above. Files are private to you."}
        </p>
      ) : (
        <ul className="divide-y divide-stone-200 rounded-md border border-stone-200 bg-white">
          {docs.map((d) => (
            <li key={d.id}>
              <DocumentRow doc={d} />
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
