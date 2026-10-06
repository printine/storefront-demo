import { MenuEditor } from "@/components/admin/MenuEditor";
export default async function MenuPage({ params, searchParams }: { params: Promise<{ id: string }>; searchParams: Promise<{ created?: string }> }) {
  return <MenuEditor id={(await params).id} created={(await searchParams).created === "1"} />;
}
