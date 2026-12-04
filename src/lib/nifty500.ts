import { useEffect, useState } from "react";
import { getNifty500Model, loadNifty500Model, type Nifty500Model } from "@/lib/data";

/**
 * The Nifty 500 model, loaded on first use. Returns null until it (and the
 * extension prices its picks need) has arrived; pass `active` false to skip
 * the download when the Nifty 500 choice is not in use.
 */
export function useNifty500Model(active = true): Nifty500Model | null {
  const [model, setModel] = useState<Nifty500Model | null>(getNifty500Model);
  useEffect(() => {
    if (!active || model) return;
    let live = true;
    loadNifty500Model().then((m) => { if (live) setModel(m); });
    return () => { live = false; };
  }, [active, model]);
  return model;
}
