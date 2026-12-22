// POST /api/check
// { blog_id, items } — 최대 3개를 순차 확인(0.45초 간격)해서
// 네이버 블로그 검색 결과에 제목 그대로 노출되는지 확인합니다.
// 상태: exposed(검색에 나옴) / pending(발행 24시간 이내 · 반영 대기) / missing(나오지 않음) / error(확인 못 함)
// 서버에는 아무 기록도 저장하지 않습니다.

const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

const SEARCH_HEADERS = {
  "User-Agent": UA,
  "Accept-Language": "ko-KR,ko;q=0.9",
  Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
  Referer: "https://www.naver.com/",
};

const MAX_ITEMS = 3;
const ITEM_DELAY_MS = 450;
const FETCH_TIMEOUT_MS = 5000;

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function extractBlogId(raw) {
  let s = String(raw == null ? "" : raw).trim();
  if (!s) return "";
  const q = s.match(/[?&]blogId=([A-Za-z0-9._-]{2,40})/i);
  if (q) s = q[1];
  s = s.replace(/^https?:\/\//i, "");
  s = s.replace(/^(m\.)?blog\.naver\.com\//i, "");
  s = s.replace(/^rss\.blog\.naver\.com\//i, "");
  s = s.split("?")[0].split("#")[0].split("/")[0];
  s = s.replace(/\.xml$/i, "").trim();
  return /^[A-Za-z0-9._-]{2,40}$/.test(s) ? s : "";
}

function str(v, maxLen) {
  const s = String(v == null ? "" : v);
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function normalizeItem(it) {
  const src = it && typeof it === "object" ? it : {};
  const hours = Number(src.hours_ago);
  return {
    title: str(src.title, 300),
    link: str(src.link, 600),
    log_no: str(src.log_no, 40),
    category: str(src.category, 100),
    pub_iso: str(src.pub_iso, 40),
    date_label: str(src.date_label, 20),
    date_full: str(src.date_full, 40),
    hours_ago: Number.isFinite(hours) ? hours : 9999,
  };
}

function makeSearchQuery(title) {
  return String(title || "")
    .replace(/["'“”‘’\[\]]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function escapeRegExp(s) {
  return String(s).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function isExposed(html, blogId, logNo) {
  const id = escapeRegExp(blogId);
  const markerRe = new RegExp("blog\\.naver\\.com/" + id + "(?![A-Za-z0-9._-])", "i");
  const paramRe = new RegExp("blogid=" + id + "(?![A-Za-z0-9._-])", "i");
  if (!markerRe.test(html) && !paramRe.test(html)) return false;
  if (!logNo) return true;
  return html.indexOf(logNo) !== -1;
}

async function fetchSearch(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), FETCH_TIMEOUT_MS);
  try {
    const r = await fetch(url, {
      headers: SEARCH_HEADERS,
      redirect: "follow",
      signal: ctrl.signal,
    });
    const text = await r.text();
    return { status: r.status, text };
  } finally {
    clearTimeout(timer);
  }
}

async function checkOnePost(blogId, item) {
  const title = item.title;
  const logNo = item.log_no;
  const hoursAgo = Number(item.hours_ago);
  const qText = makeSearchQuery(title);

  const userSearchUrl =
    "https://search.naver.com/search.naver?ssc=tab.blog.all&query=" + encodeURIComponent(qText);
  const quotedSearchUrl =
    "https://search.naver.com/search.naver?ssc=tab.blog.all&query=" +
    encodeURIComponent('"' + qText + '"');

  const out = Object.assign({}, item, { status: "error", reason: "", search_url: userSearchUrl });

  if (!qText) {
    out.reason = "제목 없음";
    return out;
  }

  try {
    // 1) 제목을 큰따옴표로 감싼 정확 검색
    const exact = await fetchSearch(quotedSearchUrl);
    if (exact.status !== 200) {
      out.status = "error";
      out.reason = "HTTP " + exact.status;
      return out;
    }
    if (isExposed(exact.text, blogId, logNo)) {
      out.status = "exposed";
      out.reason = "제목 검색 노출";
      return out;
    }

    // 2) 대괄호·기호가 섞인 제목은 정확 검색이 비어 버리는 경우가 있어
    //    따옴표 없는 제목 검색으로 한 번 더 확인
    const plain = await fetchSearch(userSearchUrl);
    if (plain.status !== 200) {
      out.status = "error";
      out.reason = "HTTP " + plain.status;
      return out;
    }
    if (isExposed(plain.text, blogId, logNo)) {
      out.status = "exposed";
      out.reason = "제목 검색 노출";
      return out;
    }

    const noResult =
      exact.text.indexOf("검색결과가 없습니다") !== -1 ||
      plain.text.indexOf("검색결과가 없습니다") !== -1;
    const looksLikeResultPage = exact.text.length > 30000 || plain.text.length > 30000;

    if (noResult || looksLikeResultPage) {
      if (Number.isFinite(hoursAgo) && hoursAgo >= 0 && hoursAgo < 24) {
        out.status = "pending";
        out.reason = "발행 24시간 이내 · 반영 대기";
      } else {
        out.status = "missing";
        out.reason = "제목 검색 미노출";
      }
    } else {
      out.status = "error";
      out.reason = "응답 확인 불가";
    }
  } catch (e) {
    out.status = "error";
    out.reason = e && e.name === "AbortError" ? "시간 초과" : "요청 실패";
  }

  return out;
}

module.exports = async function handler(req, res) {
  if (req.method !== "POST") {
    res.setHeader("Allow", "POST");
    return sendJson(res, 405, { error: "POST 요청만 지원해요." });
  }
  let body = req.body;
  if (typeof body === "string") {
    try {
      body = JSON.parse(body);
    } catch (_e) {
      body = {};
    }
  }
  body = body && typeof body === "object" ? body : {};

  const blogId = extractBlogId(body.blog_id);
  const items = Array.isArray(body.items) ? body.items.slice(0, MAX_ITEMS) : null;
  if (!blogId || !items) {
    return sendJson(res, 400, { error: "잘못된 요청이에요." });
  }

  const results = [];
  for (let i = 0; i < items.length; i++) {
    if (i > 0) await sleep(ITEM_DELAY_MS);
    results.push(await checkOnePost(blogId, normalizeItem(items[i])));
  }
  return sendJson(res, 200, { results });
};

module.exports.checkOnePost = checkOnePost;
module.exports.extractBlogId = extractBlogId;
