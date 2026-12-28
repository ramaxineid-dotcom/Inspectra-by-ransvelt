
const MAX_SIZE = 3 * 1024 * 1024;
const TIMEOUT = 15000;
const MAX_REDIRECTS = 5;

function isBlockedHost(host) {
  host = host.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal")
  ) return true;

  // Blokir IP lokal dan jaringan privat IPv4.
  const ip = host.match(/^(\d+)\.(\d+)\.(\d+)\.(\d+)$/);

  if (ip) {
    const [a, b, c, d] = ip.slice(1).map(Number);

    if ([a, b, c, d].some(n => n > 255)) return true;

    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }

  // Blokir alamat IPv6 lokal.
  if (
    host === "::" ||
    host === "::1" ||
    host.startsWith("fc") ||
    host.startsWith("fd") ||
    host.startsWith("fe80")
  ) return true;

  return false;
}

function validateURL(value) {
  let url;

  try {
    url = new URL(value);
  } catch {
    throw new Error("URL tidak valid.");
  }

  if (!["http:", "https:"].includes(url.protocol)) {
    throw new Error("Hanya URL HTTP dan HTTPS yang didukung.");
  }

  if (url.username || url.password) {
    throw new Error("URL dengan kredensial tidak didukung.");
  }

  if (isBlockedHost(url.hostname)) {
    throw new Error("Alamat lokal atau privat tidak diizinkan.");
  }

  return url;
}

async function readLimited(response) {
  const reader = response.body.getReader();
  const chunks = [];
  let total = 0;

  while (true) {
    const { done, value } = await reader.read();

    if (done) break;

    total += value.byteLength;

    if (total > MAX_SIZE) {
      await reader.cancel();
      throw new Error("Ukuran HTML melebihi batas 3 MB.");
    }

    chunks.push(value);
  }

  const merged = new Uint8Array(total);
  let offset = 0;

  for (const chunk of chunks) {
    merged.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder("utf-8").decode(merged);
}

async function fetchPublicPage(initialURL) {
  let target = validateURL(initialURL);

  for (let attempt = 0; attempt <= MAX_REDIRECTS; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), TIMEOUT);

    try {
      const response = await fetch(target.href, {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "INSPECTRA-Public-HTML-Inspector/1.0",
          "Accept": "text/html,application/xhtml+xml"
        }
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");

        if (!location) {
          throw new Error("Redirect tidak memiliki tujuan.");
        }

        if (attempt === MAX_REDIRECTS) {
          throw new Error("Terlalu banyak redirect.");
        }

        target = validateURL(new URL(location, target).href);
        continue;
      }

      if (!response.ok) {
        throw new Error(`Website mengembalikan HTTP ${response.status}.`);
      }

      const type = response.headers.get("content-type") || "";

      if (
        !type.includes("text/html") &&
        !type.includes("application/xhtml+xml") &&
        !type.includes("text/plain")
      ) {
        throw new Error("Respons bukan dokumen HTML.");
      }

      const html = await readLimited(response);

      if (!html.trim()) {
        throw new Error("Dokumen HTML kosong.");
      }

      return {
        html,
        finalURL: target.href,
        contentType: type
      };

    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error("Gagal mengikuti redirect.");
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return res.status(405).json({
      success: false,
      error: "Method tidak diizinkan."
    });
  }

  try {
    const rawURL = req.query.url;

    if (typeof rawURL !== "string" || !rawURL) {
      return res.status(400).json({
        success: false,
        error: "Parameter URL wajib diisi."
      });
    }

    if (rawURL.length > 2048) {
      return res.status(400).json({
        success: false,
        error: "URL terlalu panjang."
      });
    }

    const result = await fetchPublicPage(rawURL);

    return res.status(200).json({
      success: true,
      source: result.html,
      finalURL: result.finalURL,
      contentType: result.contentType,
      size: new TextEncoder().encode(result.html).length
    });

  } catch (error) {
    const message =
      error.name === "AbortError"
        ? "Website terlalu lama merespons."
        : error.message || "Gagal mengambil website.";

    return res.status(502).json({
      success: false,
      error: message
    });
  }
}
