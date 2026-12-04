import { AhmUploadView } from "./ahm-upload-view";
import { requireAdminPage } from "@/lib/require-admin-page";

export default async function AhmUploadPage() {
  await requireAdminPage();
  return <AhmUploadView />;
}
