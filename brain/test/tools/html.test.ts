import { describe, expect, it } from 'vitest'
import { htmlToMarkdown, needsBrowser, outline } from '../../src/tools/util/html'

const para = (n: number) => `<p>Paragraph ${n}: ${'The Reserve Bank kept the repo rate unchanged at 5.5 percent, citing easing inflation. '.repeat(3)}</p>`

const article = `<!doctype html><html lang="en"><head>
<title>RBI holds rates | Example News</title>
<meta property="og:title" content="RBI holds repo rate at 5.5%">
<meta property="article:published_time" content="2026-10-08T05:30:00Z">
<meta name="description" content="The MPC voted 6-0.">
</head><body>
<header><nav><a href="/">Home</a><a href="/business">Business</a></nav></header>
<div class="cookie-banner">We use cookies</div>
<article>
  <h1>RBI holds repo rate at 5.5%</h1>
  <p class="byline">By A. Reporter</p>
  ${para(1)}${para(2)}
  <h2>What it means for EMIs</h2>
  <ul><li>Home loans: <strong>no change</strong></li><li>Car loans: see <a href="/rates">rates</a></li></ul>
  <table><tr><th>Rate</th><th>Value</th></tr><tr><td>Repo</td><td>5.5%</td></tr><tr><td>CRR</td><td>3%</td></tr></table>
  <pre><code class="language-js">const emi = p * r</code></pre>
  ${para(3)}${para(4)}
</article>
<aside>Related: other stories</aside>
<footer>© Example</footer>
<script>window.track()</script>
</body></html>`

describe('htmlToMarkdown', () => {
  const page = htmlToMarkdown(article, 'https://news.example/business/rbi')
  it('extracts title, date and description', () => {
    expect(page.title).toContain('RBI holds repo rate')
    expect(page.published).toBe('2026-10-08T05:30:00Z')
    expect(page.description).toBe('The MPC voted 6-0.')
    expect(page.lang).toBe('en')
  })
  it('writes markdown: headings, lists, links (absolute), tables, code', () => {
    expect(page.markdown).toContain('## What it means for EMIs')
    expect(page.markdown).toContain('- Home loans: **no change**')
    expect(page.markdown).toContain('[rates](https://news.example/rates)')
    expect(page.markdown).toContain('| Rate | Value |')
    expect(page.markdown).toContain('| Repo | 5.5% |')
    expect(page.markdown).toContain('```js\nconst emi = p * r\n```')
  })
  it('drops nav, scripts, cookie banners and footers', () => {
    expect(page.markdown).not.toContain('window.track')
    expect(page.markdown).not.toContain('We use cookies')
    expect(page.markdown).not.toContain('© Example')
  })
})

describe('listing pages fall back to the whole body', () => {
  const listing = `<html><head><title>Latest news</title></head><body><nav>menu</nav><main>
    ${Array.from({ length: 12 }, (_, i) => `<div class="card"><h3><a href="/story/${i}">Headline number ${i} about the economy and markets</a></h3><span>2 hours ago</span></div>`).join('')}
  </main></body></html>`
  it('keeps the links', () => {
    const page = htmlToMarkdown(listing, 'https://news.example/')
    expect(page.markdown).toContain('[Headline number 3 about the economy and markets](https://news.example/story/3)')
    expect(page.markdown).not.toContain('menu')
  })
})

describe('card layouts', () => {
  it('keeps a space between adjacent inline elements', () => {
    const html = `<html><body><main>${Array.from({ length: 6 }, (_, i) => `<div><time>October ${i + 1}, 2026</time><a href="/p/${i}">Post ${i} title here</a></div>`).join('')}</main></body></html>`
    expect(htmlToMarkdown(html, 'https://blog.example/').markdown).toContain('October 2, 2026 [Post 1 title here](https://blog.example/p/1)')
  })
})

describe('needsBrowser', () => {
  it('flags empty SPA shells and JS walls', () => {
    const spa = '<html><body><div id="root"></div><script src="/app.js"></script></body></html>'
    expect(needsBrowser(spa, htmlToMarkdown(spa, 'https://x.example/'))).toBe(true)
    const wall = `<html><body><p>Please enable JavaScript to continue. ${'x'.repeat(300)}</p></body></html>`
    expect(needsBrowser(wall, htmlToMarkdown(wall, 'https://x.example/'))).toBe(true)
    expect(needsBrowser(article, htmlToMarkdown(article, 'https://x.example/'))).toBe(false)
  })
})

describe('outline', () => {
  it('lists headings', () => {
    expect(outline('# A\ntext\n## B\n#### deep\n### C')).toEqual(['# A', '## B', '### C'])
  })
})
