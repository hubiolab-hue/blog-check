// POST /api/rss
// 네이버 블로그 공개 RSS(rss.blog.naver.com/{id}.xml)를 읽어
// 블로그 정보 + 최근 글 20개 + 활동 통계(최근 30일 발행 수, 평균 발행 간격, 최근 글 시각, 8주 막대)를 돌려줍니다.
// 서버에는 아무 기록도 저장하지 않습니다.

const KST_OFFSET_MS = 9 * 60 * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;
const UA =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";

function sendJson(res, status, body) {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader("Cache-Control", "no-store");
  res.end(JSON.stringify(body));
}

function extractBlogId(raw) {
  let s = String(raw == null ? "" : raw).trim();
  if (!s) return "";
  // blog.naver.com/PostList.naver?blogId=xxx 형태도 허용
  const q = s.match(/[?&]blogId=([A-Za-z0-9._-]{2,40})/i);
  if (q) s = q[1];
  s = s.replace(/^https?:\/\//i, "");
  s = s.replace(/^(m\.)?blog\.naver\.com\//i, "");
  s = s.replace(/^rss\.blog\.naver\.com\//i, "");
  s = s.split("?")[0].split("#")[0].split("/")[0];
  s = s.replace(/\.xml$/i, "").trim();
  return /^[A-Za-z0-9._-]{2,40}$/.test(s) ? s : "";
}

async function fetchText(url, timeoutMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      headers: {
        "User-Agent": UA,
        "Accept-Language": "ko-KR,ko;q=0.9",
        Accept: "application/xml,text/xml,text/html;q=0.9,*/*;q=0.8",
        Referer: "https://www.naver.com/",
      },
      redirect: "follow",
      signal: ctrl.signal,
    });
    const text = await r.text();
    return { status: r.status, text };
  } finally {
    clearTimeout(timer);
  }
}

function unwrap(raw) {
  if (raw == null) return "";
  let s = String(raw).trim();
  const m = s.match(/^<!\[CDATA\[([\s\S]*?)\]\]>$/);
  if (m) return m[1].trim();
  return s
    .replace(/<!\[CDATA\[/g, "")
    .replace(/\]\]>/g, "")
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
      try {
        return String.fromCodePoint(parseInt(h, 16));
      } catch (_e) {
        return "";
      }
    })
    .replace(/&#(\d+);/g, (_, d) => {
      try {
        return String.fromCodePoint(parseInt(d, 10));
      } catch (_e) {
        return "";
      }
    })
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&")
    .trim();
}

function tag(block, name) {
  const re = new RegExp("<" + name + ">([\\s\\S]*?)</" + name + ">", "i");
  const m = block.match(re);
  return m ? unwrap(m[1]) : "";
}

function cleanLink(link) {
  if (!link) return "";
  return String(link).split("?")[0];
}

function parsePubDate(raw) {
  if (!raw) return null;
  const d = new Date(raw);
  return isNaN(d.getTime()) ? null : d;
}

function kstShift(dt) {
  // KST 벽시계 값을 UTC getter로 읽을 수 있게 9시간 밀어 둔 Date
  return new Date(dt.getTime() + KST_OFFSET_MS);
}

function pad2(n) {
  return n < 10 ? "0" + n : "" + n;
}

function fetchRssData(blogId) {
  return fetchText("https://rss.blog.naver.com/" + encodeURIComponent(blogId) + ".xml", 9000).then(
    ({ status, text }) => {
      if (status !== 200) {
        const err = new Error("RSS HTTP " + status);
        err.publicMessage =
          "RSS를 불러오지 못했어요 (HTTP " + status + "). 블로그 아이디를 확인해 주세요.";
        throw err;
      }
      if (text.indexOf("<rss") === -1 && text.indexOf("<channel") === -1) {
        const err = new Error("not rss");
        err.publicMessage = "유효한 네이버 블로그 RSS가 아니에요. 아이디를 확인해 주세요.";
        throw err;
      }

      const firstItemIdx = text.search(/<item>/i);
      const channelBlock = firstItemIdx >= 0 ? text.slice(0, firstItemIdx) : text;

      const blogTitle = tag(channelBlock, "title") || blogId;
      const blogDesc = tag(channelBlock, "description") || "";
      const blogLink =
        cleanLink(tag(channelBlock, "link")) || "https://blog.naver.com/" + blogId;

      const now = new Date();
      const nowShift = kstShift(now);

      const allItems = [];
      const itemRe = /<item>([\s\S]*?)<\/item>/gi;
      let m;
      while ((m = itemRe.exec(text)) !== null) {
        const block = m[1];
        const title = tag(block, "title");
        const link = cleanLink(tag(block, "link"));
        const pubRaw = tag(block, "pubDate");
        const category = tag(block, "category");
        const dt = parsePubDate(pubRaw);
        const lm = link.match(/\/(\d{6,})/);
        const logNo = lm ? lm[1] : "";
        const sh = dt ? kstShift(dt) : null;
        allItems.push({
          title,
          link,
          log_no: logNo,
          category,
          pub_iso: dt ? dt.toISOString() : "",
          date_label: sh ? pad2(sh.getUTCMonth() + 1) + "." + pad2(sh.getUTCDate()) : "-",
          date_full: sh
            ? sh.getUTCFullYear() +
              "-" +
              pad2(sh.getUTCMonth() + 1) +
              "-" +
              pad2(sh.getUTCDate()) +
              " " +
              pad2(sh.getUTCHours()) +
              ":" +
              pad2(sh.getUTCMinutes())
            : "-",
          hours_ago: dt
            ? Math.round(((now.getTime() - dt.getTime()) / 3600000) * 10) / 10
            : 9999,
          _dt: dt,
        });
      }

      const dts = allItems.map((x) => x._dt).filter((d) => d !== null);
      const cutoff30 = new Date(now.getTime() - 30 * DAY_MS);
      const last30 = dts.filter((d) => d >= cutoff30).length;

      let avgGapDays = null;
      if (dts.length >= 2) {
        const sorted = dts.slice().sort((a, b) => b - a).slice(0, 20);
        let sum = 0;
        for (let i = 0; i < sorted.length - 1; i++) {
          sum += Math.max(0, (sorted[i].getTime() - sorted[i + 1].getTime()) / DAY_MS);
        }
        avgGapDays = Math.round((sum / (sorted.length - 1)) * 10) / 10;
      }

      let latestDaysAgo = null;
      let latestLabel = "-";
      if (dts.length > 0) {
        const newest = dts.reduce((a, b) => (a > b ? a : b));
        const diffHours = Math.max(0, (now.getTime() - newest.getTime()) / 3600000);
        latestDaysAgo = Math.round((diffHours / 24) * 10) / 10;
        if (diffHours < 1) latestLabel = "방금 전";
        else if (diffHours < 24) latestLabel = Math.floor(diffHours) + "시간 전";
        else latestLabel = Math.floor(diffHours / 24) + "일 전";
      }

      // 8주 막대 그래프: 이번 주 월요일 00:00(KST) 기준, 7주 전 → 이번 주
      const dow = (nowShift.getUTCDay() + 6) % 7; // 월=0
      const todayKstUtcMs = Date.UTC(
        nowShift.getUTCFullYear(),
        nowShift.getUTCMonth(),
        nowShift.getUTCDate()
      );
      const thisMondayKstMs = todayKstUtcMs - dow * DAY_MS; // KST 벽시계 기준 ms
      const weeks = [];
      for (let w = 7; w >= 0; w--) {
        const startKstMs = thisMondayKstMs - w * 7 * DAY_MS;
        const startReal = startKstMs - KST_OFFSET_MS;
        const endReal = startReal + 7 * DAY_MS;
        const cnt = dts.filter((d) => d.getTime() >= startReal && d.getTime() < endReal).length;
        const sd = new Date(startKstMs); // UTC getter = KST 달력
        weeks.push({
          label: w === 0 ? "이번 주" : sd.getUTCMonth() + 1 + "." + sd.getUTCDate(),
          count: cnt,
        });
      }

      const items20 = allItems.slice(0, 20).map((x) => {
        const y = Object.assign({}, x);
        delete y._dt;
        return y;
      });

      return {
        blog_id: blogId,
        blog_title: blogTitle,
        blog_desc: blogDesc,
        blog_link: blogLink,
        checked_date: nowShift.getUTCFullYear() +
          "-" + pad2(nowShift.getUTCMonth() + 1) + "-" + pad2(nowShift.getUTCDate()),
        checked_at:
          nowShift.getUTCFullYear() +
          "-" +
          pad2(nowShift.getUTCMonth() + 1) +
          "-" +
          pad2(nowShift.getUTCDate()) +
          " " +
          pad2(nowShift.getUTCHours()) +
          ":" +
          pad2(nowShift.getUTCMinutes()),
        activity: {
          total_rss: allItems.length,
          last_30_days: last30,
          avg_gap_days: avgGapDays,
          latest_days_ago: latestDaysAgo,
          latest_label: latestLabel,
          weeks,
        },
        items: items20,
      };
    }
  );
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
  const blogId = extractBlogId(body.input);
  if (!blogId) {
    return sendJson(res, 400, {
      error: "네이버 블로그 아이디 또는 주소(blog.naver.com/아이디)를 입력해 주세요.",
    });
  }
  try {
    const data = await fetchRssData(blogId);
    return sendJson(res, 200, data);
  } catch (e) {
    const msg =
      e && e.publicMessage
        ? e.publicMessage
        : "RSS를 불러오지 못했어요. 잠시 후 다시 시도해 주세요.";
    return sendJson(res, 400, { error: msg });
  }
};

module.exports.extractBlogId = extractBlogId;
