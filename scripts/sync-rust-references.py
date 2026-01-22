#!/usr/bin/env python3
"""
Rust Learning Reference Sync Script

Syncs reference materials from various sources:
- mdBook sites (HTML → markdown)
- GitHub repos (direct markdown fetch)
- PDFs (download + extract chapters)

Output: references/{source-name}/{nn}-{chapter-slug}.md
"""

import hashlib
import json
import os
import re
import sys
import time
from pathlib import Path
from urllib.parse import urljoin, urlparse

import requests
from bs4 import BeautifulSoup
from markdownify import markdownify as md

# Try to import pymupdf (fitz)
try:
    import fitz  # PyMuPDF
    HAS_PYMUPDF = True
except ImportError:
    HAS_PYMUPDF = False
    print("⚠️  PyMuPDF not available. PDF extraction will be skipped.")

# Configuration
BASE_DIR = Path(__file__).parent.parent
REFERENCES_DIR = BASE_DIR / "references"

# Source definitions
MDBOOK_SOURCES = [
    {
        "name": "effective-rust",
        "url": "https://www.lurklurk.org/effective-rust/",
        "description": "Idiomatic Rust patterns and common pitfalls"
    },
    {
        "name": "rust-design-patterns",
        "url": "https://rust-unofficial.github.io/patterns/",
        "description": "Rust idioms, design patterns, and anti-patterns"
    },
    {
        "name": "rust-api-guidelines",
        "url": "https://rust-lang.github.io/api-guidelines/",
        "description": "Rust library design conventions"
    },
    {
        "name": "rust-atomics-and-locks",
        "url": "https://marabos.nl/atomics/",
        "description": "Concurrency and memory ordering in Rust"
    },
    {
        "name": "async-book",
        "url": "https://rust-lang.github.io/async-book/",
        "description": "Asynchronous programming in Rust"
    },
    {
        "name": "rustonomicon",
        "url": "https://doc.rust-lang.org/nomicon/",
        "description": "The Dark Arts of Unsafe Rust"
    },
    {
        "name": "rust-macros",
        "url": "https://veykril.github.io/tlborm/",
        "description": "The Little Book of Rust Macros"
    },
]

GITHUB_SOURCES = [
    {
        "name": "apollo-rust-best-practices",
        "repo": "apollographql/rust-best-practices",
        "description": "Apollo's Rust best practices and standards"
    },
]

PDF_SOURCES = [
    {
        "name": "rust-in-action",
        "url": "https://github.com/rustaccato/road-to-being-master-rustacean/raw/main/Rust%20in%20Action.pdf",
        "description": "Systems concepts and practical Rust projects"
    },
    {
        "name": "rust-for-rustaceans",
        "url": "https://github.com/rustaccato/road-to-being-master-rustacean/raw/main/Rust%20for%20Rustaceans.pdf",
        "description": "Deep dives and advanced traits"
    },
    {
        "name": "black-hat-rust",
        "url": "https://github.com/rustaccato/road-to-being-master-rustacean/raw/main/Black%20Hat%20Rust.pdf",
        "description": "Security and offensive tooling in Rust"
    },
]


def slugify(text: str) -> str:
    """Convert text to URL-friendly slug."""
    text = text.lower().strip()
    text = re.sub(r'[^\w\s-]', '', text)
    text = re.sub(r'[-\s]+', '-', text)
    return text.strip('-')


def fetch_url(url: str, timeout: int = 30) -> requests.Response | None:
    """Fetch URL with error handling."""
    try:
        headers = {
            'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Rust-Learning-Sync/1.0'
        }
        response = requests.get(url, headers=headers, timeout=timeout)
        response.raise_for_status()
        return response
    except requests.RequestException as e:
        print(f"  ✗ Failed to fetch {url}: {e}")
        return None


def clean_html_content(soup: BeautifulSoup) -> BeautifulSoup:
    """Remove navigation, sidebars, scripts, and other non-content elements."""
    # Remove common non-content elements
    for selector in [
        'nav', 'header', 'footer', 'aside',
        '.sidebar', '.nav', '.navigation', '.menu',
        '.header', '.footer', '.toc',
        'script', 'style', 'noscript',
        '.buttons', '.nav-chapters', '.nav-wrapper',
        '#sidebar', '#menu-bar', '.page-wrapper > .buttons',
    ]:
        for elem in soup.select(selector):
            elem.decompose()
    
    return soup


def extract_main_content(soup: BeautifulSoup) -> str:
    """Extract main content from HTML and convert to markdown."""
    # Clean the HTML first
    soup = clean_html_content(soup)
    
    # Try to find main content area
    main_content = None
    for selector in ['main', 'article', '.content', '#content', '.main', '.chapter']:
        main_content = soup.select_one(selector)
        if main_content:
            break
    
    if not main_content:
        main_content = soup.body if soup.body else soup
    
    # Convert to markdown
    markdown = md(str(main_content), heading_style="ATX", bullets="-")
    
    # Clean up excessive newlines
    markdown = re.sub(r'\n{3,}', '\n\n', markdown)
    
    return markdown.strip()


def sync_mdbook(source: dict) -> list[dict]:
    """Sync an mdBook site to markdown files."""
    name = source["name"]
    base_url = source["url"]
    description = source["description"]
    
    print(f"📚 Syncing {name}...")
    
    output_dir = REFERENCES_DIR / name
    output_dir.mkdir(parents=True, exist_ok=True)
    
    chapters = []
    
    # Fetch the SUMMARY.md or index to discover chapters
    summary_urls = [
        urljoin(base_url, "SUMMARY.html"),
        urljoin(base_url, "print.html"),
        base_url,
    ]
    
    soup = None
    for url in summary_urls:
        response = fetch_url(url)
        if response:
            soup = BeautifulSoup(response.text, 'html.parser')
            break
    
    if not soup:
        print(f"  ✗ Could not fetch {name}")
        return chapters
    
    # Find all chapter links
    chapter_links = []
    for link in soup.find_all('a', href=True):
        href = link.get('href', '')
        text = link.get_text(strip=True)
        
        # Skip navigation and empty links
        if not text or not href:
            continue
        if href.startswith('#') or href.startswith('javascript:'):
            continue
        if any(skip in href.lower() for skip in ['print.html', 'summary.html']):
            continue
        
        # Make absolute URL
        full_url = urljoin(base_url, href)
        
        # Only include links within the same domain
        if urlparse(full_url).netloc == urlparse(base_url).netloc:
            chapter_links.append((text, full_url))
    
    # Remove duplicates while preserving order
    seen = set()
    unique_links = []
    for text, url in chapter_links:
        # Normalize URL (remove fragment)
        clean_url = url.split('#')[0]
        if clean_url not in seen and clean_url != base_url.rstrip('/'):
            seen.add(clean_url)
            unique_links.append((text, clean_url))
    
    # Fetch and convert each chapter
    for i, (title, url) in enumerate(unique_links, 1):
        response = fetch_url(url)
        if not response:
            continue
        
        chapter_soup = BeautifulSoup(response.text, 'html.parser')
        content = extract_main_content(chapter_soup)
        
        if not content or len(content) < 100:  # Skip very short/empty pages
            continue
        
        slug = slugify(title)[:50]
        filename = f"{i:02d}-{slug}.md"
        filepath = output_dir / filename
        
        # Add header with source info
        full_content = f"# {title}\n\n> Source: {url}\n\n{content}"
        
        filepath.write_text(full_content, encoding='utf-8')
        print(f"  ✓ {filename}")
        
        chapters.append({
            "number": i,
            "title": title,
            "filename": filename,
            "source_url": url
        })
    
    # Write metadata
    meta = {
        "source": name,
        "base_url": base_url,
        "description": description,
        "chapters": chapters
    }
    (output_dir / "_meta.json").write_text(json.dumps(meta, indent=2), encoding='utf-8')
    
    return chapters


def sync_github_repo(source: dict) -> list[dict]:
    """Sync markdown files from a GitHub repository."""
    name = source["name"]
    repo = source["repo"]
    description = source["description"]
    
    print(f"📚 Syncing {name} from GitHub...")
    
    output_dir = REFERENCES_DIR / name
    output_dir.mkdir(parents=True, exist_ok=True)
    
    chapters = []
    
    # Use GitHub API to list files
    api_url = f"https://api.github.com/repos/{repo}/contents"
    response = fetch_url(api_url)
    
    if not response:
        # Try fetching README directly as fallback
        readme_url = f"https://raw.githubusercontent.com/{repo}/main/README.md"
        response = fetch_url(readme_url)
        if response:
            filepath = output_dir / "01-readme.md"
            content = f"# {name}\n\n> Source: https://github.com/{repo}\n\n{response.text}"
            filepath.write_text(content, encoding='utf-8')
            print(f"  ✓ 01-readme.md")
            chapters.append({
                "number": 1,
                "title": "README",
                "filename": "01-readme.md",
                "source_url": readme_url
            })
        return chapters
    
    files = response.json()
    if not isinstance(files, list):
        print(f"  ✗ Unexpected response from GitHub API")
        return chapters
    
    # Filter for markdown files
    md_files = [f for f in files if f.get('name', '').endswith('.md')]
    
    for i, file_info in enumerate(md_files, 1):
        filename = file_info['name']
        download_url = file_info.get('download_url')
        
        if not download_url:
            continue
        
        response = fetch_url(download_url)
        if not response:
            continue
        
        # Extract title from content or filename
        content = response.text
        title_match = re.search(r'^#\s+(.+)$', content, re.MULTILINE)
        title = title_match.group(1) if title_match else filename.replace('.md', '').replace('-', ' ').title()
        
        slug = slugify(title)[:50]
        out_filename = f"{i:02d}-{slug}.md"
        filepath = output_dir / out_filename
        
        # Add source header if not present
        if not content.startswith('# '):
            content = f"# {title}\n\n{content}"
        
        # Add source blockquote
        source_line = f"\n> Source: https://github.com/{repo}/blob/main/{filename}\n\n"
        lines = content.split('\n', 1)
        if len(lines) > 1:
            content = lines[0] + source_line + lines[1]
        else:
            content = lines[0] + source_line
        
        filepath.write_text(content, encoding='utf-8')
        print(f"  ✓ {out_filename}")
        
        chapters.append({
            "number": i,
            "title": title,
            "filename": out_filename,
            "source_url": download_url
        })
    
    # Write metadata
    meta = {
        "source": name,
        "repo": repo,
        "description": description,
        "chapters": chapters
    }
    (output_dir / "_meta.json").write_text(json.dumps(meta, indent=2), encoding='utf-8')
    
    return chapters


def sync_pdf(source: dict) -> list[dict]:
    """Download PDF and extract chapters."""
    if not HAS_PYMUPDF:
        print(f"⚠️  Skipping {source['name']} (PyMuPDF not available)")
        return []
    
    name = source["name"]
    url = source["url"]
    description = source["description"]
    
    print(f"📚 Syncing {name} (PDF)...")
    
    output_dir = REFERENCES_DIR / name
    output_dir.mkdir(parents=True, exist_ok=True)
    
    pdf_path = output_dir / "_source.pdf"
    chapters = []
    
    # Download PDF if not exists
    if not pdf_path.exists():
        print(f"  ⬇️  Downloading PDF...")
        response = fetch_url(url, timeout=120)
        if not response:
            return chapters
        
        pdf_path.write_bytes(response.content)
        print(f"  ✓ Downloaded {pdf_path.name}")
    else:
        print(f"  ℹ️  Using cached {pdf_path.name}")
    
    # Extract chapters using PyMuPDF
    try:
        doc = fitz.open(pdf_path)
        
        # Get table of contents
        toc = doc.get_toc()
        
        if not toc:
            # No TOC, create single file with all content
            print(f"  ℹ️  No TOC found, extracting as single document")
            text = ""
            for page in doc:
                text += page.get_text()
            
            filepath = output_dir / "01-full-content.md"
            content = f"# {name.replace('-', ' ').title()}\n\n> Source: {url}\n\n{text}"
            filepath.write_text(content, encoding='utf-8')
            print(f"  ✓ 01-full-content.md")
            
            chapters.append({
                "number": 1,
                "title": "Full Content",
                "filename": "01-full-content.md",
                "source_url": url
            })
        else:
            # Extract chapters based on TOC
            for i, (level, title, page) in enumerate(toc):
                if level > 1:  # Skip subsections
                    continue
                
                # Find end page
                end_page = len(doc)
                for j, (_, _, p) in enumerate(toc[i+1:]):
                    if toc[i+1+j][0] <= level:
                        end_page = p
                        break
                
                # Extract text from chapter pages
                text = ""
                for page_num in range(page - 1, min(end_page, len(doc))):
                    text += doc[page_num].get_text()
                
                if not text.strip():
                    continue
                
                chapter_num = len(chapters) + 1
                slug = slugify(title)[:50]
                filename = f"{chapter_num:02d}-{slug}.md"
                filepath = output_dir / filename
                
                content = f"# {title}\n\n> Source: {url} (Page {page})\n\n{text}"
                filepath.write_text(content, encoding='utf-8')
                print(f"  ✓ {filename}")
                
                chapters.append({
                    "number": chapter_num,
                    "title": title,
                    "filename": filename,
                    "source_url": f"{url}#page={page}"
                })
        
        doc.close()
        
    except Exception as e:
        print(f"  ✗ Failed to extract PDF: {e}")
    
    # Write metadata
    meta = {
        "source": name,
        "source_url": url,
        "description": description,
        "chapters": chapters
    }
    (output_dir / "_meta.json").write_text(json.dumps(meta, indent=2), encoding='utf-8')
    
    return chapters


def generate_index(all_sources: dict[str, dict]) -> None:
    """Generate the master INDEX.md file."""
    print("\n📝 Generating INDEX.md...")
    
    lines = [
        "# Rust Learning References",
        "",
        "Master index of all synced reference materials.",
        "",
        f"Last updated: {time.strftime('%Y-%m-%d %H:%M:%S')}",
        "",
    ]
    
    for source_name, info in sorted(all_sources.items()):
        description = info.get("description", "")
        chapters = info.get("chapters", [])
        source_type = info.get("type", "unknown")
        
        lines.append(f"## {source_name}")
        lines.append("")
        lines.append(f"*{description}*")
        lines.append("")
        
        if chapters:
            for chapter in chapters:
                title = chapter.get("title", "Untitled")
                filename = chapter.get("filename", "")
                if filename:
                    lines.append(f"- [{title}]({source_name}/{filename})")
            lines.append("")
        else:
            lines.append("*No chapters synced*")
            lines.append("")
        
        lines.append("---")
        lines.append("")
    
    index_path = REFERENCES_DIR / "INDEX.md"
    index_path.write_text('\n'.join(lines), encoding='utf-8')
    print(f"✓ Generated {index_path}")


def main():
    """Main sync function."""
    print("🦀 Rust Learning Reference Sync")
    print("=" * 40)
    
    REFERENCES_DIR.mkdir(parents=True, exist_ok=True)
    
    all_sources = {}
    
    # Sync mdBook sources
    print("\n📖 mdBook Sources")
    print("-" * 40)
    for source in MDBOOK_SOURCES:
        chapters = sync_mdbook(source)
        all_sources[source["name"]] = {
            "description": source["description"],
            "chapters": chapters,
            "type": "mdbook"
        }
        time.sleep(1)  # Be nice to servers
    
    # Sync GitHub sources
    print("\n🐙 GitHub Sources")
    print("-" * 40)
    for source in GITHUB_SOURCES:
        chapters = sync_github_repo(source)
        all_sources[source["name"]] = {
            "description": source["description"],
            "chapters": chapters,
            "type": "github"
        }
    
    # Sync PDF sources
    print("\n📕 PDF Sources")
    print("-" * 40)
    for source in PDF_SOURCES:
        chapters = sync_pdf(source)
        all_sources[source["name"]] = {
            "description": source["description"],
            "chapters": chapters,
            "type": "pdf"
        }
    
    # Generate index
    generate_index(all_sources)
    
    print("\n" + "=" * 40)
    print("✅ Sync complete!")
    print(f"   Sources: {len(all_sources)}")
    total_chapters = sum(len(s["chapters"]) for s in all_sources.values())
    print(f"   Chapters: {total_chapters}")


if __name__ == "__main__":
    main()
