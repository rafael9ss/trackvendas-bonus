import { createClient } from "@supabase/supabase-js";

const url = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const publishableKey = import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY as string | undefined;

export const hasSupabaseConfig = Boolean(url && publishableKey && !url.includes("your-project"));

export const supabase = hasSupabaseConfig ? createClient(url!, publishableKey!) : null;
