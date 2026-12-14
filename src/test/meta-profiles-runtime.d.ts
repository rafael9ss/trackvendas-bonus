// Edge imports exercised in Vitest; implementations still run on Deno in production.
declare const Deno: {
  env: { get(name: string): string | undefined };
  serve(handler: (request: Request) => Response | Promise<Response>): void;
};
declare module "npm:@supabase/supabase-js@2.112.4" {
  export type SupabaseClient = import("@supabase/supabase-js").SupabaseClient;
  export const createClient: typeof import("@supabase/supabase-js").createClient;
}
