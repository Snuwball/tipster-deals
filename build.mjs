import { readFile, writeFile } from "node:fs/promises";

const SITEMAP = "https://www.tipster.io/sitemap.xml";
const decode = (s) =>
  s
    .replace(/&oslash;/g, "ø").replace(/&aring;/g, "å").replace(/&aelig;/g, "æ")
    .replace(/&Oslash;/g, "Ø").replace(/&Aring;/g, "Å").replace(/&AElig;/g, "Æ")
    .replace(/&rsquo;|&lsquo;/g, "'").replace(/&ndash;/g, "–").replace(/&mdash;/g, "—")
    .replace(/&ldquo;|&rdquo;/g, '"').replace(/&ntilde;/g, "ñ").replace(/&nbsp;/g, " ")
    .replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n))
    .replace(/&quot;/g, '"').replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

const meta = (html, prop) =>
  decode(
    (html.match(new RegExp(`<meta (?:property|name)="${prop}" content="([^"]*)"`, "i")) ?? [])[1] ?? "",
  ).replace(/\s+/g, " ").trim();

const text = (s) =>
  decode(s.replace(/<br\s*\/?>/gi, "\n").replace(/<[^>]+>/g, ""))
    .replace(/[ \t]+/g, " ").replace(/\n\s*/g, "\n").trim();

function sections(html) {
  return html.split('class="accordion__item"').slice(1).map((chunk) => {
    const title = text((chunk.match(/accordion__title-text"[^>]*>([\s\S]*?)(?:<\/span>|<\/div>)/) ?? [])[1] ?? "")
      .replace(/^\+\s*/, "");
    const body = text((chunk.split('accordion__content">')[1] ?? "").split(/<div class="mapcon|<\/div>/)[0].replace(/<!--[\s\S]*?-->/g, ""));
    return { title, body };
  }).filter((s) => s.body && !/^what are tipster/i.test(s.title));
}

function parseSitemap(xml) {
  return [...xml.matchAll(/<url>([\s\S]*?)<\/url>/g)]
    .map(([, b]) => ({
      url: (b.match(/<loc>(.*?)<\/loc>/) ?? [])[1],
      lastmod: (b.match(/<lastmod>(.*?)<\/lastmod>/) ?? [])[1] ?? "",
    }))
    .filter((u) => u.url && /\/team\/\d+\.html$/.test(u.url));
}

async function get(url) {
  const res = await fetch(url, { headers: { "user-agent": "Mozilla/5.0 deals-viewer" } });
  if (!res.ok) throw new Error(`${url} -> ${res.status}`);
  return res.text();
}

const robots = await get("https://www.tipster.io/robots.txt").catch(() => "");
const disallowed = [...robots.matchAll(/^Disallow:\s*(\S+)/gim)].map((m) => m[1]);
const entries = parseSitemap(await get(SITEMAP)).filter(({ url }) => {
  const blocked = disallowed.some((p) => new URL(url).pathname.startsWith(p));
  if (blocked) console.log(`skipping (robots.txt): ${url}`);
  return !blocked;
});
const deals = await Promise.all(
  entries.map(async ({ url, lastmod }) => {
    const id = url.match(/(\d+)\.html$/)[1];
    try {
      const html = await get(url);
      const price = (html.match(/id="deal-buy-total-t">([\d.,]+)<\/span><span class="money">&nbsp;(\w+)/) ?? []).slice(1, 3).join(" ");
      return {
        url, lastmod, id,
        title: meta(html, "og:title"),
        partner: text((html.match(/id="teamtoppartner">([\s\S]*?)<\/div>/) ?? [])[1] ?? ""),
        price,
        oldPrice: (html.match(/id="dealpriceold">([\d.,]+)<\/span>/) ?? [])[1] ?? "",
        description: meta(html, "description"),
        image: meta(html, "og:image"),
        sections: sections(html),
        pending: parseFloat(price) <= 1,
      };
    } catch (e) {
      console.error(String(e));
      return { url, lastmod, id, title: url, partner: "", price: "", description: "", image: "", sections: [] };
    }
  }),
);
const hidden = JSON.parse(await readFile(new URL("./hidden.json", import.meta.url), "utf8"));
const nameRx = new RegExp(hidden.titlePatterns.join("|"), "i");
const keep = (d) =>
  d.price.endsWith(hidden.currency) && !nameRx.test(`${d.title} ${d.partner}`) && !hidden.ids.includes(d.id);
const all = deals.length;
for (const d of deals.filter((d) => !keep(d))) console.log(`hiding ${d.id}: ${d.partner || d.title} [${d.price || "no price"}]`);
deals.splice(0, deals.length, ...deals.filter(keep));
console.log(`hid ${all - deals.length}`);
deals.sort((a, b) => b.lastmod.localeCompare(a.lastmod) || +b.id - +a.id);
await writeFile(
  new URL("./deals.json", import.meta.url),
  JSON.stringify({ generated: new Date().toISOString(), deals }, null, 2),
);
console.log(`${deals.length} deals written`);
