import { useQuery } from "@tanstack/react-query";
import { queryClient } from "./queryClient";
import { USER_QUERY_KEY } from "./auth";

export interface GiftCollectionView {
  id: string;
  name: string;
  value: number;
  imageUrl: string | null;
  kind?: "nft" | "regular";
}

export interface InventoryItem {
  id: string;
  collectionId: string;
  name: string;
  giftName: string | null;
  number: number | null;
  model: string | null;
  backdrop: string | null;
  imageUrl: string | null;
  value: number;
  priced: boolean;
  isNft: boolean;
  kind?: "nft" | "regular";
  status: "available" | "withdrawing";
  source: string;
}

export interface CaseDrop {
  id: string;
  kind: "stars" | "gift";
  value: number;
  name: string;
  imageUrl: string | null;
  collectionId: string | null;
  chance: number;
}

export interface CaseSummary {
  id: string;
  name: string;
  price: number;
  imageUrl: string | null;
  topDrops: Omit<CaseDrop, "chance">[];
  category?: { id: string; name: string; sortOrder: number } | null;
}

export interface CaseDetails {
  id: string;
  name: string;
  price: number;
  imageUrl: string | null;
  rtp: number;
  drops: CaseDrop[];
}

export const INVENTORY_KEY = ["/api/gifts/inventory"];
export const COLLECTIONS_KEY = ["/api/gifts/collections"];

export function useInventory() {
  return useQuery<InventoryItem[]>({ queryKey: INVENTORY_KEY });
}

export function useGiftCollections() {
  return useQuery<GiftCollectionView[]>({ queryKey: COLLECTIONS_KEY, staleTime: 60_000 });
}

export function useGiftInfo() {
  return useQuery<{ accountUsername: string | null; enabled: boolean; regularEnabled?: boolean; upgrade?: { rtp: number; maxChance: number } }>({ queryKey: ["/api/gifts/info"], staleTime: 60_000 });
}

/** After any action that changes balance or items. */
export function refreshWallet() {
  queryClient.invalidateQueries({ queryKey: INVENTORY_KEY });
  queryClient.invalidateQueries({ queryKey: USER_QUERY_KEY });
}

/** Reads the error text from an apiRequest error ("400: {"error":"..."}"). */
export function apiErrorText(error: unknown, fallback = "Ошибка"): string {
  const message = error instanceof Error ? error.message : String(error ?? "");
  const json = message.slice(message.indexOf("{"));
  try {
    const parsed = JSON.parse(json);
    return parsed.errorRu || parsed.error || fallback;
  } catch {
    return message.replace(/^\d+:\s*/, "") || fallback;
  }
}
