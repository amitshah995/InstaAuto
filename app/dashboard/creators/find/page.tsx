import { CreatorDirectory } from "@/components/creators/BrandCreators"
export default async function Page({ searchParams }: { searchParams: Promise<{ campaignId?: string }> }) {
  const { campaignId } = await searchParams
  return <CreatorDirectory campaignId={typeof campaignId === "string" ? campaignId : undefined} />
}
