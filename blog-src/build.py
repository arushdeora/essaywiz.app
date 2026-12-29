#!/usr/bin/env python3
"""EssayWiz blog builder: blog-src/posts/*.md  ->  blog/<slug>/index.html, plus blog/index.html and sitemap.xml.

Older hand-made posts are listed in blog-src/catalog.json and are left as they are.
Each new post is a Markdown file named YYYY-MM-DD-slug.md that starts with:
---
title: ...
description: ...      (one line, ~150 characters, shown on Google)
date: YYYY-MM-DD
emoji: 📚
lead: ...           (opening paragraph under the title)
short: MLA citations  (breadcrumb name, a few words)
tool: /citation-generator/ | Open the Citation Generator
cta: /citation-generator/ | Try the Citation Generator
---
Write the body in Markdown. Use <div class="box" markdown="1"> ... </div> for a highlighted box.
End with "## FAQ" and lines of "**Question?**" followed by the answer paragraph: they also go into Google's FAQ data.
Run:  pip install markdown  &&  python3 blog-src/build.py
"""
import datetime, html, json, pathlib, re
import markdown

ROOT = pathlib.Path(__file__).resolve().parent.parent
SRC, BLOG, SITE = ROOT / 'blog-src' / 'posts', ROOT / 'blog', 'https://essaywiz.app'
FOOT = ('<footer><main style="padding:0 16px"><a href="/">EssayWiz</a> · <a href="/blog/">Blog</a> · <a href="/privacy.html">Privacy</a> · '
        '<a href="/terms.html">Terms</a> · <a href="/refund.html">Refunds</a> · <a href="/contact.html">Contact</a></main></footer>\n</body>\n</html>\n')


def head(title, desc, url, ld):
    t, d = html.escape(title), html.escape(desc)
    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="/favicon.ico" sizes="48x48">
<link rel="icon" type="image/png" sizes="192x192" href="/icon-192.png">
<link rel="apple-touch-icon" href="/apple-touch-icon.png">
<meta name="theme-color" content="#1d3a6e">
<title>{t}</title>
<meta name="description" content="{d}">
<link rel="canonical" href="{url}">
<meta property="og:type" content="article">
<meta property="og:url" content="{url}">
<meta property="og:title" content="{t}">
<meta property="og:description" content="{d}">
<meta name="twitter:card" content="summary">
<script type="application/ld+json">{json.dumps(ld, ensure_ascii=False)}</script>
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="preconnect" href="https://fonts.gstatic.com" crossorigin>
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Source+Serif+4:opsz,wght@8..60,600;8..60,700&family=Source+Sans+3:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/blog/blog.css?v=6">
<script defer src="/_vercel/insights/script.js"></script>
<script defer src="/visit.js"></script>
<script defer src="/blog/blog.js?v=2"></script>
</head>
<body>
"""


def pretty(d):
    return datetime.date.fromisoformat(d).strftime('%B %-d, %Y')


def link(field, default):
    href, _, label = (field or default).partition('|')
    return href.strip(), label.strip()


def parse(path):
    m = re.match(r'^---\n(.*?)\n---\n(.*)$', path.read_text(encoding='utf-8'), re.S)
    if not m:
        raise SystemExit(f'{path.name}: missing --- header')
    meta = {}
    for line in m.group(1).splitlines():
        if ':' in line:
            k, v = line.split(':', 1)
            meta[k.strip()] = v.strip()
    for k in ('title', 'description', 'date'):
        if not meta.get(k):
            raise SystemExit(f'{path.name}: missing {k}')
    datetime.date.fromisoformat(meta['date'])
    body_md = m.group(2)
    faq = []
    fm = re.search(r'^## FAQ\s*$(.*?)(?=^## |\Z)', body_md, re.M | re.S)
    if fm:
        for q, a in re.findall(r'\*\*(.+?\?)\*\*\s*\n(.+?)(?=\n\s*\n|\Z)', fm.group(1), re.S):
            faq.append((q.strip(), ' '.join(a.split())))
    body = markdown.markdown(body_md, extensions=['tables', 'sane_lists', 'md_in_html'])
    body = re.sub(r'<table>', '<div class="tablewrap"><table>', body).replace('</table>', '</table></div>')
    return {**meta, 'slug': re.sub(r'^\d{4}-\d{2}-\d{2}-', '', path.stem), 'body': body, 'faq': faq, 'emoji': meta.get('emoji', '📝')}


today = datetime.date.today().isoformat()
new = [p for p in (parse(p) for p in sorted(SRC.glob('*.md'))) if p['date'] <= today]  # future-dated posts wait until their day
old = json.loads((ROOT / 'blog-src' / 'catalog.json').read_text(encoding='utf-8'))
slugs = {p['slug'] for p in new}
allposts = sorted(new + [o for o in old if o['slug'] not in slugs], key=lambda p: (p['date'], p['slug'] in slugs), reverse=True)

for p in new:
    url = f"{SITE}/blog/{p['slug']}/"
    ld = [{"@context": "https://schema.org", "@type": "Article", "headline": p['title'], "description": p['description'],
           "datePublished": p['date'], "dateModified": p['date'], "author": {"@type": "Organization", "name": "EssayWiz"},
           "publisher": {"@type": "Organization", "name": "EssayWiz", "logo": {"@type": "ImageObject", "url": f"{SITE}/icon-192.png"}},
           "mainEntityOfPage": url}]
    if p['faq']:
        ld.append({"@context": "https://schema.org", "@type": "FAQPage", "mainEntity": [
            {"@type": "Question", "name": q, "acceptedAnswer": {"@type": "Answer", "text": re.sub(r'\[([^\]]+)\]\([^)]+\)', r'\1', a).replace('*', '')}} for q, a in p['faq']]})
    ld.append({"@context": "https://schema.org", "@type": "BreadcrumbList", "itemListElement": [
        {"@type": "ListItem", "position": 1, "name": "EssayWiz", "item": f"{SITE}/"},
        {"@type": "ListItem", "position": 2, "name": "Blog", "item": f"{SITE}/blog/"},
        {"@type": "ListItem", "position": 3, "name": p.get('short') or p['title'], "item": url}]})
    tool_href, tool_label = link(p.get('tool'), '/ | Open EssayWiz')
    cta_href, cta_label = link(p.get('cta'), '/essay-checker/ | Check your essay free')
    more = [q for q in allposts if q['slug'] != p['slug']][:4]
    others = ''.join(f'<a href="/blog/{q["slug"]}/">{html.escape(q["title"].split(" (")[0].split(":")[0])}</a>' for q in more)
    page = head(f"{p['title']} – EssayWiz", p['description'], url, ld)
    page += f"""<div class="progress" aria-hidden="true"></div>
<header class="top"><a class="brand" href="/">Essay<b>Wiz</b></a><a class="go" href="{html.escape(tool_href)}">{html.escape(tool_label)} →</a></header>
<main>
<article class="post">
<p class="meta"><a href="/blog/">Blog</a> · {pretty(p['date'])}</p>
<h1>{html.escape(p['title'])}</h1>
<p class="lead">{html.escape(p.get('lead') or p['description'])}</p>
{p['body']}
<hr />
<a class="cta" href="{html.escape(cta_href)}">{html.escape(cta_label)}</a>
<p class="note">EssayWiz is free to start: sign in with Google, no card needed.</p>
<h2>More guides</h2>
<nav class="others">{others}</nav>
</article>
</main>
"""
    out = BLOG / p['slug']
    out.mkdir(parents=True, exist_ok=True)
    (out / 'index.html').write_text(page + FOOT, encoding='utf-8')

# blog index
cards = ''.join(
    f'<a class="card{" featured" if n == 0 else ""}" href="/blog/{p["slug"]}/"><span class="emoji" aria-hidden="true">{p["emoji"]}</span>'
    f'{"<span class=\"new\">New</span>" if n == 0 else ""}<p class="meta">{pretty(p["date"])}</p><h2>{html.escape(p["title"])}</h2>'
    f'<p>{html.escape(p["description"])}</p><span class="more">Read guide →</span></a>\n' for n, p in enumerate(allposts))
idx = head('EssayWiz Blog – Essay Writing, Citations and Plagiarism Guides', 'Simple, honest guides for students on writing essays, citing sources and checking for plagiarism.',
           f'{SITE}/blog/', {"@context": "https://schema.org", "@type": "Blog", "name": "EssayWiz Blog", "url": f"{SITE}/blog/"})
idx += f"""<header class="top"><a class="brand" href="/">Essay<b>Wiz</b></a><a class="go" href="/">Open EssayWiz →</a></header>
<main>
<section class="hero"><span class="chip">✍️ Free study guides</span>
<h1>EssayWiz <span>Blog</span></h1>
<p class="lead">Simple, honest guides to writing, citing and checking your own essays.</p></section>
<div class="grid">
{cards}</div>
<section class="band"><h2>Got an essay due?</h2><p>Paste it in and catch mistakes before your teacher does.</p><a class="cta" href="/essay-checker/">Check your essay free</a></section>
</main>
"""
(BLOG / 'index.html').write_text(idx + FOOT, encoding='utf-8')

# sitemap: keep every non-post line, rewrite the post lines
sm = (ROOT / 'sitemap.xml').read_text(encoding='utf-8')
keep = [l for l in sm.splitlines() if not re.search(r'/blog/[^<]+/</loc>', l) and '</urlset>' not in l]
posts_lines = [f'  <url><loc>{SITE}/blog/{p["slug"]}/</loc><lastmod>{p["date"]}</lastmod><priority>0.6</priority></url>' for p in sorted(allposts, key=lambda p: p['date'])]
(ROOT / 'sitemap.xml').write_text('\n'.join(keep + posts_lines + ['</urlset>']) + '\n', encoding='utf-8')
print(f'Built {len(new)} new posts, {len(allposts)} in the blog')
