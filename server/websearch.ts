/**
 * Web search through a real headless browser.
 * Public search pages block plain HTTP requests, so JobLoop opens them in Chromium (Playwright).
 * Yahoo gives direct result links; Brave links are resolved by opening the result in a new tab.
 */

export interface SearchHit {
  engine: string;
  title: string;
  site: string;
  url: string;
  snippet: string;
}

const JOB_HINT_RE =
  /indeed|naukri|lever|greenhouse|ashby|workable|smartrecruiters|myworkdayjobs|glassdoor|foundit|monster|cutshort|apna|shine\.com|instahyre|internshala|linkedin|career|jobs?|hiring|opening|position|vacanc|apply/i;

function clean(s: string): string {
  return s.replace(/\s+/g, ' ').trim();
}

function decodeContinue(url: string): string {
  try {
    const u = new URL(url);
    const cont = u.searchParams.get('continue') || u.searchParams.get('url');
    if (cont && /^https?:\/\//.test(cont)) return cont;
    if (/indeed\.com/.test(url) && u.searchParams.get('jk')) {
      return `https://in.indeed.com/viewjob?jk=${u.searchParams.get('jk')}`;
    }
  } catch {
    // Not a URL we can parse.
  }
  return url;
}

async function yahooSearch(
  page: import('playwright').Page,
  query: string,
): Promise<Omit<SearchHit, 'engine'>[]> {
  await page.goto(`https://search.yahoo.com/search?p=${encodeURIComponent(query)}`, {
    waitUntil: 'domcontentloaded',
    timeout: 30000,
  });
  await page.waitForTimeout(2800);
  return page.evaluate(() => {
    const out: { title: string; site: string; url: string; snippet: string }[] = [];
    for (const d of Array.from(document.querySelectorAll('div.algo')).slice(0, 12)) {
      const a = d.querySelector('.compTitle a') as HTMLAnchorElement | null;
      const h3 = d.querySelector('h3');
      const snip = d.querySelector('.compText');
      const href = a?.getAttribute('href') || '';
      if (!href || !/^https?:\/\//.test(href)) continue;
      let site = '';
      try {
        site = new URL(href).hostname.replace(/^www\./, '');
      } catch {
        // ignore
      }
      out.push({
        title: (h3?.textContent || a?.textContent || '').replace(/\s+/g, ' ').trim(),
        site,
        url: href,
        snippet: (snip?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 600),
      });
    }
    return out;
  });
}

async function resolveBraveHref(context: import('playwright').BrowserContext, href: string): Promise<string> {
  const page = await context.newPage();
  try {
    await page.goto('about:blank');
    const full = href.startsWith('http') ? href : `https://search.brave.com${href}`;
    await page.setContent(`<a id="x" target="_blank" rel="noopener" href="${full.replace(/"/g, '&quot;')}">x</a>`);
    const popupPromise = context.waitForEvent('page', { timeout: 15000 }).catch(() => null);
    await page.evaluate(() => (document.getElementById('x') as HTMLAnchorElement).click());
    const popup = await popupPromise;
    if (!popup) return '';
    await popup.waitForLoadState('domcontentloaded', { timeout: 20000 }).catch(() => {});
    await popup.waitForTimeout(900);
    const url = decodeContinue(popup.url());
    await popup.close();
    if (/search\.brave\.com\/go\/v1/.test(url)) return '';
    return url;
  } catch {
    return '';
  } finally {
    await page.close().catch(() => {});
  }
}

async function braveSearch(
  context: import('playwright').BrowserContext,
  query: string,
): Promise<SearchHit[]> {
  const page = await context.newPage();
  try {
    await page.goto(`https://search.brave.com/search?q=${encodeURIComponent(query)}&source=web`, {
      waitUntil: 'domcontentloaded',
      timeout: 30000,
    });
    await page.waitForTimeout(3000);
    const raw = await page.evaluate(() => {
      const out: { title: string; site: string; href: string; snippet: string }[] = [];
      for (const rc of Array.from(document.querySelectorAll('div.result-content')).slice(0, 12)) {
        const a = rc.querySelector('a') as HTMLAnchorElement | null;
        const href = a?.getAttribute('href') || '';
        if (!href.startsWith('/go/v1')) continue;
        const site = (rc.querySelector('.site-name-content .desktop-small-semibold')?.textContent || '').replace(/\s+/g, ' ').trim();
        const cite = (rc.querySelector('cite')?.textContent || '').replace(/\s+/g, ' ').trim();
        const titleEl = rc.querySelector('.title, [class*="title"]');
        let title = (titleEl?.textContent || a?.innerText || '').replace(/\s+/g, ' ').trim();
        if (site && title.startsWith(site)) title = title.slice(site.length).trim();
        if (cite && title.startsWith(cite)) title = title.slice(cite.length).trim();
        const snipEl =
          rc.querySelector('.snippet-description, [class*="snippet-description"], .description, [class*="description"]') ||
          a;
        const snippet = (snipEl?.textContent || '').replace(/\s+/g, ' ').trim().slice(0, 700);
        out.push({ title: title.slice(0, 220), site, href, snippet });
      }
      return out;
    });
    const out: SearchHit[] = [];
    for (const r of raw) {
      const hintText = `${r.site} ${r.title} ${r.snippet}`;
      if (!JOB_HINT_RE.test(hintText) && !/^https?:/.test(r.href)) continue;
      if (!JOB_HINT_RE.test(hintText)) continue;
      const url = await resolveBraveHref(context, r.href);
      if (!url) continue;
      let site = r.site;
      try {
        site = new URL(url).hostname.replace(/^www\./, '');
      } catch {
        // keep the site label
      }
      out.push({ engine: 'brave', title: clean(r.title), site, url, snippet: clean(r.snippet) });
      if (out.length >= 8) break;
    }
    return out;
  } catch {
    return [];
  } finally {
    await page.close().catch(() => {});
  }
}

/**
 * Search the web for a few queries. Returns result titles, URLs and snippets.
 * Throws only when the browser itself cannot start.
 */
export async function webSearch(queries: string[]): Promise<SearchHit[]> {
  const unique = Array.from(new Set(queries.map((q) => q.trim()).filter(Boolean))).slice(0, 5);
  if (!unique.length) return [];
  let chromium: typeof import('playwright').chromium;
  try {
    ({ chromium } = await import('playwright'));
  } catch {
    throw new Error('Web search needs the Playwright browser. Run npm run browser:install.');
  }
  let browser: import('playwright').Browser;
  try {
    browser = await chromium.launch({ headless: true });
  } catch {
    throw new Error('Web search could not start Chromium. Run npm run browser:install.');
  }
  const hits: SearchHit[] = [];
  const seen = new Set<string>();
  const newContext = () =>
    browser.newContext({
      locale: 'en-IN',
      userAgent:
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
      viewport: { width: 1280, height: 900 },
    });
  try {
    for (const query of unique) {
      let result: SearchHit[] = [];
      // A fresh context per query keeps the search pages from rate-limiting the next query.
      const context = await newContext();
      try {
        const page = await context.newPage();
        const yahoo = await yahooSearch(page, query);
        result = yahoo
          .filter((r) => JOB_HINT_RE.test(`${r.site} ${r.title} ${r.snippet} ${r.url}`))
          .map((r) => ({ engine: 'yahoo', ...r, title: clean(r.title), snippet: clean(r.snippet) }));
        await page.close().catch(() => {});
        const usable = result.filter((h) => !/indeed\.[a-z.]+\/(q-|jobs?\?)/i.test(h.url));
        if (usable.length < 2) {
          const brave = await braveSearch(context, query);
          if (brave.length > result.length) result = brave;
        }
      } catch {
        result = result ?? [];
      } finally {
        await context.close().catch(() => {});
      }
      for (const hit of result) {
        const key = hit.url.replace(/[?#].*$/, '');
        if (seen.has(key)) continue;
        seen.add(key);
        hits.push(hit);
      }
      await new Promise((r) => setTimeout(r, 1500));
    }
  } finally {
    await browser.close().catch(() => {});
  }
  return hits;
}
