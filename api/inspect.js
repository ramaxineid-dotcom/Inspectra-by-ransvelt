
const dns = require("node:dns").promises;
const net = require("node:net");

const MAX_SIZE = 4 * 1024 * 1024;
const TIMEOUT = 15000;
const MAX_REDIRECTS = 5;

const TYPES = {
  html: ["text/html"],
  htm: ["text/html"],
  css: ["text/css"],
  js: ["text/javascript", "application/javascript", "application/x-javascript"],
  mjs: ["text/javascript", "application/javascript"],
  cjs: ["text/javascript", "application/javascript"],
  json: ["application/json", "text/json"],
  map: ["application/json", "text/json"],
  xml: ["application/xml", "text/xml"],
  svg: ["image/svg+xml"],
  txt: ["text/plain"],
  md: ["text/markdown", "text/plain"],
  yaml: ["text/yaml", "application/yaml", "text/plain"],
  yml: ["text/yaml", "application/yaml", "text/plain"],
  csv: ["text/csv", "text/plain"],
  ini: ["text/plain"],
  conf: ["text/plain"],
  config: ["text/plain", "application/json", "application/xml"],
  php: ["text/plain", "application/x-httpd-php"],
  py: ["text/plain"],
  java: ["text/plain"],
  c: ["text/plain"],
  cpp: ["text/plain"],
  h: ["text/plain"],
  cs: ["text/plain"],
  go: ["text/plain"],
  rs: ["text/plain"],
  rb: ["text/plain"],
  sh: ["text/plain"],
  sql: ["text/plain"],
  toml: ["text/plain"],
  graphql: ["text/plain"],
  vue: ["text/plain"],
  ts: ["text/plain"],
  tsx: ["text/plain"],
  jsx: ["text/plain"],
  svelte: ["text/plain"],
  env: ["text/plain"],
  properties: ["text/plain"],
  log: ["text/plain"]
};

function getExtension(url) {
  const pathname = new URL(url).pathname;
  const name = pathname.split("/").pop() || "";
  const dot = name.lastIndexOf(".");
  return dot >= 0 ? name.slice(dot + 1).toLowerCase() : "";
}

function isPrivateIP(ip) {
  const family = net.isIP(ip);

  if (family === 4) {
    const p = ip.split(".").map(Number);
    return (
      p[0] === 0 ||
      p[0] === 10 ||
      p[0] === 127 ||
      (p[0] === 169 && p[1] === 254) ||
      (p[0] === 172 && p[1] >= 16 && p[1] <= 31) ||
      (p[0] === 192 && p[1] === 168) ||
      (p[0] === 100 && p[1] >= 64 && p[1] <= 127) ||
      p[0] >= 224
    );
  }

  if (family === 6) {
    const normalized = ip.toLowerCase();
    return (
      normalized === "::1" ||
      normalized === "::" ||
      normalized.startsWith("fc") ||
      normalized.startsWith("fd") ||
      normalized.startsWith("fe8") ||
      normalized.startsWith("fe9") ||
      normalized.startsWith("fea") ||
      normalized.startsWith("feb") ||
      normalized.startsWith("::ffff:127.") ||
      normalized.startsWith("::ffff:10.") ||
      normalized.startsWith("::ffff:192.168.")
    );
  }

  return true;
}

async function validateURL(value) {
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
    throw new Error("URL dengan kredensial tidak diizinkan.");
  }

  const host = url.hostname.toLowerCase();

  if (
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host === "metadata.google.internal"
  ) {
    throw new Error("Alamat internal tidak diizinkan.");
  }

  if (net.isIP(host)) {
    if (isPrivateIP(host)) throw new Error("Alamat IP internal diblokir.");
  } else {
    const records = await dns.lookup(host, { all: true });

    if (!records.length || records.some(r => isPrivateIP(r.address))) {
      throw new Error("Host mengarah ke alamat internal atau tidak valid.");
    }
  }

  return url;
}

function detectLanguage(url, contentType) {
  const ext = getExtension(url);

  const map = {
    html: "html", htm: "html",
    css: "css",
    js: "javascript", mjs: "javascript", cjs: "javascript",
    json: "json", map: "json",
    xml: "xml", svg: "xml",
    md: "markdown",
    yaml: "yaml", yml: "yaml",
    ts: "typescript", tsx: "typescript",
    jsx: "javascript",
    py: "python",
    php: "php",
    java: "java",
    c: "c", cpp: "cpp", h: "c",
    cs: "csharp",
    go: "go",
    rs: "rust",
    rb: "ruby",
    sh: "bash",
    sql: "sql",
    toml: "toml",
    csv: "plaintext",
    txt: "plaintext",
    log: "plaintext",
    ini: "ini",
    conf: "plaintext",
    config: "plaintext",
    env: "bash",
    properties: "properties"
  };

  if (map[ext]) return map[ext];

  if (contentType.includes("json")) return "json";
  if (contentType.includes("html")) return "html";
  if (contentType.includes("css")) return "css";
  if (contentType.includes("javascript")) return "javascript";
  if (contentType.includes("xml")) return "xml";

  return "plaintext";
}

function send(res, status, data) {
  res.status(status).json(data);
}

module.exports = async (req, res) => {
  res.setHeader("Cache-Control", "no-store");
  res.setHeader("X-Content-Type-Options", "nosniff");

  if (req.method !== "GET") {
    return send(res, 405, {
      success: false,
      error: "Method tidak didukung."
    });
  }

  const target = req.query.url;

  if (!target || typeof target !== "string") {
    return send(res, 400, {
      success: false,
      error: "Parameter URL wajib diisi."
    });
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT);

  try {
    let current = target;
    let response;

    for (let i = 0; i <= MAX_REDIRECTS; i++) {
      const checked = await validateURL(current);

      response = await fetch(checked.toString(), {
        method: "GET",
        redirect: "manual",
        signal: controller.signal,
        headers: {
          "User-Agent": "INSPECTRA/2.0 Public-Source-Inspector",
          "Accept": "text/*, application/json, application/xml, image/svg+xml;q=0.9, */*;q=0.1"
        }
      });

      if ([301, 302, 303, 307, 308].includes(response.status)) {
        const location = response.headers.get("location");

        if (!location || i === MAX_REDIRECTS) {
          throw new Error("Redirect tidak dapat diikuti.");
        }

        current = new URL(location, checked).toString();
        continue;
      }

      break;
    }

    if (!response || !response.ok) {
      throw new Error(`Server tujuan merespons HTTP ${response?.status || 502}.`);
    }

    const contentType = (
      response.headers.get("content-type") || ""
    ).split(";")[0].trim().toLowerCase();

    const extension = getExtension(current);
    const allowedTypes = TYPES[extension];

    const isTextType =
      contentType.startsWith("text/") ||
      contentType === "application/json" ||
      contentType.endsWith("+json") ||
      contentType === "application/xml" ||
      contentType.endsWith("+xml") ||
      contentType === "image/svg+xml";

    if (!isTextType) {
      throw new Error("File binary atau tipe file ini belum didukung.");
    }

    if (
      allowedTypes &&
      !allowedTypes.includes(contentType) &&
      !contentType.startsWith("text/")
    ) {
      throw new Error("Content-Type file tidak cocok dengan format yang diminta.");
    }

    const declaredSize = Number(response.headers.get("content-length") || 0);

    if (declaredSize > MAX_SIZE) {
      throw new Error("File terlalu besar. Maksimum 4 MB.");
    }

    const reader = response.body.getReader();
    const chunks = [];
    let total = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;

      total += value.length;

      if (total > MAX_SIZE) {
        await reader.cancel();
        throw new Error("File melebihi batas ukuran 4 MB.");
      }

      chunks.push(value);
    }

    const buffer = Buffer.concat(chunks);
    const source = new TextDecoder("utf-8", { fatal: false }).decode(buffer);

    return send(res, 200, {
      success: true,
      source,
      finalURL: current,
      contentType,
      extension: getExtension(current),
      language: detectLanguage(current, contentType),
      size: buffer.length,
      lines: source.split("\n").length
    });

  } catch (error) {
    return send(res, 502, {
      success: false,
      error: error.name === "AbortError"
        ? "Koneksi timeout."
        : error.message || "Gagal membaca file."
    });
  } finally {
    clearTimeout(timer);
  }
};
