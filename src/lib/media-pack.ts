import type { AppMode } from "./app-mode.ts";
import { evaluateMediaPackExportGate, type ExportGateCheckResult } from "./export-gates.ts";
import { emptyListingContent, normalizeListingContent } from "./listing.ts";
import { getContentDetail } from "./repository.ts";
import { listStandaloneStudioAssets } from "./standalone-image-studio.ts";
import { listStandaloneVideoAssets } from "./standalone-video-studio.ts";
import { readStoredImage } from "./storage.ts";
import { buildZipBuffer, type ZipEntry } from "./zip.ts";

export type PreparedMediaPack = {
  buffer: Buffer;
  filename: string;
  imageCount: number;
  videoCount: number;
  caseId: string;
};

export type MediaPackPreparation =
  | { allowed: true; pack: PreparedMediaPack }
  | { allowed: false; gate: Extract<ExportGateCheckResult, { allowed: false }> };

function safeSlug(input: string): string {
  return (input || "product")
    .replace(/[^a-zA-Z0-9\u4e00-\u9fa5_-]+/g, "_")
    .replace(/^_+|_+$/g, "")
    .slice(0, 40) || "product";
}

function sanitize(value: string): string {
  return (value || "").replace(/[\t\r\n]+/g, " ").trim();
}

function buildFlatFileTsv(input: {
  asin: string;
  title: string;
  brand: string;
  priceUsd: string;
  bullets: string[];
  description: string;
  keywords: string;
}): string {
  const headers = [
    "item_sku",
    "external_product_id",
    "item_name",
    "brand_name",
    "standard_price",
    "bullet_point1",
    "bullet_point2",
    "bullet_point3",
    "bullet_point4",
    "bullet_point5",
    "product_description",
    "generic_keywords",
  ];
  const row = [
    `SKU-${input.asin}`,
    input.asin,
    input.title,
    input.brand || "Generic",
    input.priceUsd,
    input.bullets[0] || "",
    input.bullets[1] || "",
    input.bullets[2] || "",
    input.bullets[3] || "",
    input.bullets[4] || "",
    input.description,
    input.keywords,
  ].map(sanitize);
  return `${headers.join("\t")}\n${row.join("\t")}\n`;
}

export async function prepareMediaPack(caseId: string, mode: AppMode): Promise<MediaPackPreparation> {
  const detail = await getContentDetail(caseId, { mode });
  if (!detail) throw new Error("未找到对应商品案卷");
  const { productCase, costModel, selection, profile, assets, listing } = detail;
  const [studioImages, studioVideos] = await Promise.all([
    listStandaloneStudioAssets({ mode }).catch(() => []),
    listStandaloneVideoAssets({ mode }).catch(() => []),
  ]);
  const approvedMainImageCount = assets.filter(
    (asset) => asset.asset_type === "main_image" && asset.status === "approved",
  ).length;
  const boundStudioImages = studioImages.filter((image) => image.boundCases?.some((item) => item.caseId === productCase.id));
  const boundStudioVideos = studioVideos.filter((video) => video.boundCases?.some((item) => item.caseId === productCase.id));
  const gate = evaluateMediaPackExportGate({
    caseStatus: productCase.status,
    hasSelection: Boolean(selection),
    hasListing: Boolean(listing),
    listingStatus: listing?.status ?? null,
    approvedMainImageCount,
    boundMediaCount: boundStudioImages.length + boundStudioVideos.length,
  });
  if (!gate.allowed) return { allowed: false, gate };

  const content = listing ? normalizeListingContent(listing.content) : emptyListingContent();
  const salePriceUsd = costModel
    ? (costModel.assumptions.salePriceCents / 100).toFixed(2)
    : (productCase.competitor_price_cents / 100).toFixed(2);
  const entries: ZipEntry[] = [];
  const copyLines = [
    `商品标题 (Title): ${content.title || productCase.title}`,
    `品牌 (Brand): ${content.brand || ""}`,
    `ASIN: ${productCase.asin}`,
    `站点: ${productCase.marketplace} | 类目: ${productCase.category}`,
    `预计售价: $${salePriceUsd}`,
    "",
    "=== 五点卖点 (Bullet Points) ===",
    ...content.bullets.map((bullet, index) => `${index + 1}. ${bullet || "（待补充）"}`),
    "",
    "=== 商品描述 (Description) ===",
    content.description || "（待补充）",
    "",
    "=== 后台搜索词 (Search Terms) ===",
    content.searchTerms || "（待补充）",
    "",
    ...(profile ? [
      "=== 商品核心定义 ===",
      `目标人群: ${profile.target_customer}`,
      `核心差异化: ${profile.core_differentiator}`,
      `核心规格: ${profile.specifications}`,
      `包装清单: ${profile.package_contents}`,
      `禁用声明: ${profile.claims_to_avoid || "无"}`,
    ] : []),
  ];
  entries.push({ name: "01-listing-copy.txt", data: copyLines.join("\n") });
  entries.push({
    name: "02-amazon-flat-file.tsv",
    data: buildFlatFileTsv({
      asin: productCase.asin,
      title: content.title || productCase.title,
      brand: content.brand,
      priceUsd: salePriceUsd,
      bullets: content.bullets,
      description: content.description,
      keywords: content.searchTerms,
    }),
  });

  const addedKeys = new Set<string>();
  let imageIndex = 1;
  let videoIndex = 1;
  for (const asset of assets) {
    const storageKey = typeof asset.metadata?.storageKey === "string" ? asset.metadata.storageKey : "";
    if (!storageKey || addedKeys.has(storageKey)) continue;
    const loaded = await readStoredImage(storageKey).catch(() => null);
    if (!loaded) continue;
    addedKeys.add(storageKey);
    const extension = (asset.metadata?.originalName && String(asset.metadata.originalName).split(".").pop()) || "png";
    const isVideo = asset.asset_type.includes("video");
    const sequence = isVideo
      ? String(videoIndex++).padStart(2, "0")
      : String(imageIndex++).padStart(2, "0");
    entries.push({ name: `${isVideo ? "videos" : "images"}/${sequence}-${asset.asset_type}.${extension}`, data: loaded });
  }
  for (const image of boundStudioImages) {
    if (addedKeys.has(image.storageKey)) continue;
    const loaded = await readStoredImage(image.storageKey).catch(() => null);
    if (!loaded) continue;
    addedKeys.add(image.storageKey);
    entries.push({
      name: `images/${String(imageIndex++).padStart(2, "0")}-${image.slot}.${image.originalName.split(".").pop() || "png"}`,
      data: loaded,
    });
  }
  for (const video of boundStudioVideos) {
    if (addedKeys.has(video.storageKey)) continue;
    const loaded = await readStoredImage(video.storageKey).catch(() => null);
    if (!loaded) continue;
    addedKeys.add(video.storageKey);
    entries.push({
      name: `videos/${String(videoIndex++).padStart(2, "0")}-${video.templateId}.${video.originalName.split(".").pop() || "mp4"}`,
      data: loaded,
    });
  }
  const imageCount = imageIndex - 1;
  const videoCount = videoIndex - 1;
  entries.push({
    name: "manifest.json",
    data: JSON.stringify({
      exportedAt: new Date().toISOString(),
      caseId: productCase.id,
      asin: productCase.asin,
      title: productCase.title,
      marketplace: productCase.marketplace,
      category: productCase.category,
      salePriceUsd: Number(salePriceUsd),
      imageCount,
      videoCount,
      humanContentReviewRequired: true,
      externalActions: "none",
    }, null, 2),
  });
  return {
    allowed: true,
    pack: {
      buffer: buildZipBuffer(entries),
      filename: `AITrade-${productCase.asin}-${safeSlug(productCase.category)}-pack.zip`,
      imageCount,
      videoCount,
      caseId: productCase.id,
    },
  };
}
