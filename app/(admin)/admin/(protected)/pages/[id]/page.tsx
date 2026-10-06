import { PageEditor } from "@/components/admin/PageEditor";
export default async function EditPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  return <PageEditor id={(await params).id} created={(await searchParams).created === "1"} />;
}
