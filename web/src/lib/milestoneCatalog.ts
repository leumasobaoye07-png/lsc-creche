import { useEffect, useState } from "react";
import { supabase } from "./supabase";
import type { CatalogItem } from "./milestones";

let cache: CatalogItem[] | null = null;
/** Fixed milestone list, served by the database (single source of truth). */
export function useCatalog(): CatalogItem[] | null {
  const [c, setC] = useState<CatalogItem[] | null>(cache);
  useEffect(() => {
    if (cache) return;
    supabase.rpc("milestone_catalog").then(({ data }) => { if (data) { cache = data as CatalogItem[]; setC(cache); } });
  }, []);
  return c;
}

