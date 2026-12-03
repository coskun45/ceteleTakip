// PWA manifest'ini merkezi simge ayarına (public.app_branding) göre üretir.
//
// Netlify, /manifest.json isteğini buraya yönlendirir (bkz. _redirects, "200!" = proxy).
// Tarayıcı manifest'i uygulamanın kendi adresinden aldığını sanır; bu yüzden göreli
// start_url / scope / id ("./") uygulamanın köküne çözülür ve kurulu uygulamanın kimliği değişmez.
//
// Yayına alma: verify_jwt = false olmalı (Netlify proxy'si Authorization başlığı göndermez).
//   supabase functions deploy app-manifest --no-verify-jwt
// Veritabanı/ağ hatasında varsayılan simgelerle geçerli bir manifest döner (kurulum asla bozulmaz).

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const API_KEY = Deno.env.get("SUPABASE_ANON_KEY") ?? Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
const ICON_BUCKET = "app-assets";
const KEYS = ["512", "192", "180", "32", "maskable512"] as const;
const SAFE_PATH = /^icons\/[A-Za-z0-9_-]+\/[A-Za-z0-9_.-]+\.png$/;

type Branding = { icon_version: number; icon_paths: Record<string, string> | null; bg_color: string | null };

const DEFAULT_ICONS = [
  { src: "./icon-192.png", sizes: "192x192", type: "image/png", purpose: "any maskable" },
  { src: "./icon-512.png", sizes: "512x512", type: "image/png", purpose: "any maskable" },
];

async function readBranding(): Promise<Branding | null> {
  if (!SUPABASE_URL || !API_KEY) return null;
  try {
    const res = await fetch(`${SUPABASE_URL}/rest/v1/app_branding?id=eq.1&select=icon_version,icon_paths,bg_color`, {
      headers: { apikey: API_KEY, Authorization: `Bearer ${API_KEY}`, Accept: "application/json" },
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const rows = await res.json();
    return Array.isArray(rows) && rows[0] ? rows[0] as Branding : null;
  } catch {
    return null;
  }
}

function iconsFor(b: Branding | null) {
  const p = b?.icon_paths;
  if (!p || !KEYS.every((k) => typeof p[k] === "string" && SAFE_PATH.test(p[k]))) return DEFAULT_ICONS;
  const v = encodeURIComponent(String(b!.icon_version ?? 0));
  const url = (path: string) => `${SUPABASE_URL}/storage/v1/object/public/${ICON_BUCKET}/${path}?v=${v}`;
  return [
    { src: url(p["192"]), sizes: "192x192", type: "image/png", purpose: "any" },
    { src: url(p["512"]), sizes: "512x512", type: "image/png", purpose: "any" },
    { src: url(p["maskable512"]), sizes: "512x512", type: "image/png", purpose: "maskable" },
  ];
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") {
    return new Response(null, { headers: { "access-control-allow-origin": "*", "access-control-allow-methods": "GET" } });
  }
  const branding = await readBranding();
  const manifest = {
    id: "./",
    name: "Gelişim Takip",
    short_name: "Gelişim Takip",
    start_url: "./",
    scope: "./",
    display: "standalone",
    background_color: "#eef5f0",
    theme_color: "#16a34a",
    icons: iconsFor(branding),
  };
  return new Response(JSON.stringify(manifest, null, 2), {
    headers: {
      "content-type": "application/manifest+json; charset=utf-8",
      // Simge değişince tarayıcı yeni manifest'i hemen görsün; kısa CDN önbelleği yükü azaltır.
      "cache-control": "public, max-age=0, s-maxage=60, must-revalidate",
      "access-control-allow-origin": "*",
    },
  });
});
