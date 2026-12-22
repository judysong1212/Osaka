// 여행 데이터 저장소(Vercel Blob, 비공개).
// GET  /api/data → { data, etag }   (아직 저장된 게 없으면 data: null)
// PUT  /api/data  { data, etag }    → 저장. 그 사이 다른 기기가 먼저 저장했으면 409와 최신 데이터를 돌려줘요.
// 저장할 때마다 history/ 아래에 이전 버전을 남겨서, 잘못 지워져도 되돌릴 수 있어요.
import { get, put, BlobPreconditionFailedError } from "@vercel/blob";

const PATH = "trips/current.json";
const MAX = 3 * 1024 * 1024;

async function readCurrent() {
  const r = await get(PATH, { access: "private", useCache: false });
  if (!r || !r.stream) return { data: null, etag: null };
  const text = await new Response(r.stream).text();
  return { data: JSON.parse(text), etag: r.blob.etag };
}

function valid(d) {
  return d && d.v === 2 && Array.isArray(d.trips) && d.admin && typeof d.admin.pub === "string" &&
    d.trips.every((t) => t && typeof t.id === "string" && (t.pub ? t.data && typeof t.data === "object" : t.box && t.w));
}

export default async function handler(req, res) {
  res.setHeader("Cache-Control", "no-store");
  try {
    if (req.method === "GET") return res.status(200).json(await readCurrent());
    if (req.method !== "PUT") return res.status(405).json({ error: "method" });

    const body = typeof req.body === "string" ? JSON.parse(req.body) : req.body;
    const next = body && body.data;
    if (!valid(next)) return res.status(400).json({ error: "invalid" });
    const text = JSON.stringify(next);
    if (text.length > MAX) return res.status(413).json({ error: "too_large" });

    const cur = await readCurrent();
    // 관리자 열쇠는 바꿀 수 없게(관리자 비밀번호 변경은 같은 공개키로 개인키만 다시 잠그는 것이라 허용돼요)
    if (cur.data && cur.data.admin && cur.data.admin.pub !== next.admin.pub) return res.status(403).json({ error: "admin_key" });
    if (cur.etag && body.etag !== cur.etag) return res.status(409).json({ error: "conflict", ...cur });

    const opts = { access: "private", contentType: "application/json", allowOverwrite: true, addRandomSuffix: false, cacheControlMaxAge: 60 };
    if (cur.etag) opts.ifMatch = cur.etag;
    const saved = await put(PATH, text, opts);
    if (cur.data) await put(`history/${Date.now()}.json`, JSON.stringify(cur.data), { access: "private", contentType: "application/json", addRandomSuffix: false });
    return res.status(200).json({ ok: true, etag: saved.etag, savedAt: next.savedAt });
  } catch (e) {
    if (e instanceof BlobPreconditionFailedError) { const cur = await readCurrent(); return res.status(409).json({ error: "conflict", ...cur }); }
    return res.status(500).json({ error: "server", message: String(e && e.message || e) });
  }
}
