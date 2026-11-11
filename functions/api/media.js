// ไฟล์: functions/api/media.js
export async function onRequestGet(context) {
  const url = new URL(context.request.url);
  const id = url.searchParams.get("id");

  if (!id || !/^[a-zA-Z0-9_-]{15,50}$/.test(id)) {
    return new Response("Not Found", { status: 404 });
  }

  try {
    let res = await fetch(`https://lh3.googleusercontent.com/d/${id}=w1000`, {
      cf: { cacheTtl: 86400, cacheEverything: true }
    });

    if (!res.ok) {
      res = await fetch(`https://drive.google.com/thumbnail?id=${id}&sz=w1000`, {
        cf: { cacheTtl: 86400, cacheEverything: true }
      });
    }

    if (!res.ok) return new Response("Not Found", { status: 404 });

    return new Response(res.body, {
      status: 200,
      headers: {
        "Content-Type": res.headers.get("Content-Type") || "image/jpeg",
        "Cache-Control": "public, max-age=86400",
        "Server": "MSTSC-Media-Vault"
      }
    });
  } catch (_) {
    return new Response("Not Found", { status: 404 });
  }
}