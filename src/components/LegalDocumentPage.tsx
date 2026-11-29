import React, { useMemo } from 'react';
import { ArrowLeft, ExternalLink, FileText, Moon, ShieldCheck, Sun } from 'lucide-react';
import { RtoiqLogo } from './RtoiqLogo';
import {
  CURRENT_TERMS_VERSION,
  LEGAL_ROUTES,
  type LegalRouteSlug,
} from '../legal/constants';
import privacyMd from '../legal/privacy.md?raw';
import termsMd from '../legal/terms.md?raw';
import refundPolicyMd from '../legal/refund-policy.md?raw';
import securityMd from '../legal/security.md?raw';
import dpaMd from '../legal/dpa.md?raw';
import contactMd from '../legal/contact.md?raw';

const LEGAL_MARKDOWN_MAP: Record<LegalRouteSlug, string> = {
  '/privacy': privacyMd,
  '/terms': termsMd,
  '/refund-policy': refundPolicyMd,
  '/security': securityMd,
  '/dpa': dpaMd,
  '/contact': contactMd,
};

interface LegalDocumentPageProps {
  route: LegalRouteSlug;
  theme: 'light' | 'dark';
  isAuthenticated: boolean;
  onToggleTheme: () => void;
  onNavigateLegal: (path: LegalRouteSlug) => void;
  onExitLegal: () => void;
}

function renderInlineMarkdown(
  text: string,
  onNavigateLegal: (path: LegalRouteSlug) => void,
  keyPrefix: string
): React.ReactNode[] {
  const nodes: React.ReactNode[] = [];
  const tokenRegex = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\([^)]+\))/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let idx = 0;

  while ((match = tokenRegex.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const token = match[0];
    if (token.startsWith('**') && token.endsWith('**')) {
      nodes.push(
        <strong key={`${keyPrefix}-b-${idx}`} className="font-semibold text-black dark:text-white">
          {token.slice(2, -2)}
        </strong>
      );
    } else if (token.startsWith('`') && token.endsWith('`')) {
      nodes.push(
        <code
          key={`${keyPrefix}-c-${idx}`}
          className="px-1.5 py-0.5 rounded bg-neutral-100 dark:bg-neutral-800 font-mono text-[11px] text-neutral-900 dark:text-neutral-100"
        >
          {token.slice(1, -1)}
        </code>
      );
    } else if (token.startsWith('[')) {
      const linkMatch = /^\[([^\]]+)\]\(([^)]+)\)$/.exec(token);
      if (linkMatch) {
        const [, label, href] = linkMatch;
        const cleanHref = href.trim();
        const isSafeHref =
          cleanHref.startsWith('/') ||
          cleanHref.startsWith('mailto:') ||
          cleanHref.startsWith('https://') ||
          cleanHref.startsWith('http://');
        if (isSafeHref) {
          const internalRoute = LEGAL_ROUTES.find((r) => r.path === cleanHref)?.path;
          if (internalRoute) {
            nodes.push(
              <a
                key={`${keyPrefix}-l-${idx}`}
                href={internalRoute}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateLegal(internalRoute);
                }}
                className="text-[#009655] dark:text-emerald-400 underline underline-offset-4 hover:opacity-80"
              >
                {label}
              </a>
            );
          } else {
            nodes.push(
              <a
                key={`${keyPrefix}-l-${idx}`}
                href={cleanHref}
                target={cleanHref.startsWith('http') ? '_blank' : undefined}
                rel={cleanHref.startsWith('http') ? 'noopener noreferrer' : undefined}
                className="inline-flex items-center gap-1 text-[#009655] dark:text-emerald-400 underline underline-offset-4 hover:opacity-80"
              >
                <span>{label}</span>
                {cleanHref.startsWith('http') && <ExternalLink className="w-3 h-3 inline" />}
              </a>
            );
          }
        } else {
          nodes.push(label);
        }
      }
    }
    lastIndex = tokenRegex.lastIndex;
    idx += 1;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function renderMarkdownBlocks(
  rawMarkdown: string,
  onNavigateLegal: (path: LegalRouteSlug) => void
): React.ReactNode[] {
  const cleaned = rawMarkdown
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\r\n/g, '\n')
    .trim();

  const lines = cleaned.split('\n');
  const blocks: React.ReactNode[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i += 1;
      continue;
    }

    if (trimmed === '---' || trimmed === '***') {
      blocks.push(<hr key={`hr-${i}`} className="border-neutral-200 dark:border-neutral-800 my-4" />);
      i += 1;
      continue;
    }

    if (trimmed.startsWith('### ')) {
      blocks.push(
        <h3 key={`h3-${i}`} className="text-sm font-semibold text-black dark:text-white pt-2">
          {renderInlineMarkdown(trimmed.slice(4), onNavigateLegal, `h3-${i}`)}
        </h3>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('## ')) {
      blocks.push(
        <h2
          key={`h2-${i}`}
          className="text-base font-bold font-display text-black dark:text-white pt-4 pb-1 border-b border-neutral-200 dark:border-neutral-800"
        >
          {renderInlineMarkdown(trimmed.slice(3), onNavigateLegal, `h2-${i}`)}
        </h2>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('# ')) {
      blocks.push(
        <h1
          key={`h1-${i}`}
          className="text-2xl font-bold font-display tracking-tight text-black dark:text-white"
        >
          {renderInlineMarkdown(trimmed.slice(2), onNavigateLegal, `h1-${i}`)}
        </h1>
      );
      i += 1;
      continue;
    }

    if (trimmed.startsWith('> ')) {
      const quoteLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('> ')) {
        quoteLines.push(lines[i].trim().slice(2));
        i += 1;
      }
      blocks.push(
        <div
          key={`q-${i}`}
          className="rounded-lg border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 px-4 py-3 text-xs text-neutral-700 dark:text-neutral-300 leading-relaxed"
        >
          {renderInlineMarkdown(quoteLines.join(' '), onNavigateLegal, `q-${i}`)}
        </div>
      );
      continue;
    }

    if (trimmed.startsWith('|') && i + 1 < lines.length && lines[i + 1].trim().startsWith('|')) {
      const tableLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith('|')) {
        tableLines.push(lines[i].trim());
        i += 1;
      }
      const parseCells = (row: string) =>
        row
          .replace(/^\|/, '')
          .replace(/\|$/, '')
          .split('|')
          .map((c) => c.trim());

      const headers = parseCells(tableLines[0] || '');
      const bodyRows = tableLines.slice(2).map(parseCells);

      blocks.push(
        <div
          key={`tbl-${i}`}
          className="border border-neutral-200 dark:border-neutral-800 rounded-lg overflow-x-auto my-2"
        >
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 text-neutral-600 dark:text-neutral-300">
                {headers.map((h, hIdx) => (
                  <th key={hIdx} className="py-2.5 px-3 font-semibold whitespace-nowrap">
                    {renderInlineMarkdown(h, onNavigateLegal, `th-${i}-${hIdx}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-200 dark:divide-neutral-800">
              {bodyRows.map((row, rIdx) => (
                <tr key={rIdx} className="hover:bg-neutral-50/70 dark:hover:bg-neutral-900/30">
                  {row.map((cell, cIdx) => (
                    <td key={cIdx} className="py-2 px-3 text-neutral-700 dark:text-neutral-300">
                      {renderInlineMarkdown(cell, onNavigateLegal, `td-${i}-${rIdx}-${cIdx}`)}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      );
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^[-*]\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^[-*]\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ul key={`ul-${i}`} className="list-disc pl-5 space-y-1.5 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item, onNavigateLegal, `ul-${i}-${idx}`)}</li>
          ))}
        </ul>
      );
      continue;
    }

    if (/^\d+\.\s+/.test(trimmed)) {
      const items: string[] = [];
      while (i < lines.length && /^\d+\.\s+/.test(lines[i].trim())) {
        items.push(lines[i].trim().replace(/^\d+\.\s+/, ''));
        i += 1;
      }
      blocks.push(
        <ol key={`ol-${i}`} className="list-decimal pl-5 space-y-1.5 text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
          {items.map((item, idx) => (
            <li key={idx}>{renderInlineMarkdown(item, onNavigateLegal, `ol-${i}-${idx}`)}</li>
          ))}
        </ol>
      );
      continue;
    }

    const paraLines: string[] = [];
    while (
      i < lines.length &&
      lines[i].trim() !== '' &&
      !lines[i].trim().startsWith('#') &&
      !lines[i].trim().startsWith('>') &&
      !lines[i].trim().startsWith('|') &&
      lines[i].trim() !== '---' &&
      lines[i].trim() !== '***' &&
      !/^[-*]\s+/.test(lines[i].trim()) &&
      !/^\d+\.\s+/.test(lines[i].trim())
    ) {
      paraLines.push(lines[i].trim());
      i += 1;
    }

    blocks.push(
      <p key={`p-${i}`} className="text-sm leading-relaxed text-neutral-700 dark:text-neutral-300">
        {renderInlineMarkdown(paraLines.join(' '), onNavigateLegal, `p-${i}`)}
      </p>
    );
  }

  return blocks;
}

export const LegalDocumentPage: React.FC<LegalDocumentPageProps> = ({
  route,
  theme,
  isAuthenticated,
  onToggleTheme,
  onNavigateLegal,
  onExitLegal,
}) => {
  const activeMeta = LEGAL_ROUTES.find((r) => r.path === route) || LEGAL_ROUTES[0];
  const rawMarkdown = LEGAL_MARKDOWN_MAP[route] || LEGAL_MARKDOWN_MAP['/privacy'];

  const renderedBlocks = useMemo(
    () => renderMarkdownBlocks(rawMarkdown, onNavigateLegal),
    [rawMarkdown, onNavigateLegal]
  );

  return (
    <div className="min-h-screen bg-[#FAFAFA] dark:bg-[#09090B] text-black dark:text-white flex flex-col">
      {/* Top Bar */}
      <header className="sticky top-0 z-30 border-b border-neutral-200 dark:border-neutral-800 bg-white/95 dark:bg-[#111113]/95 backdrop-blur-xs">
        <div className="max-w-5xl mx-auto px-6 py-3.5 flex items-center justify-between gap-8">
          <a
            href="/"
            onClick={(e) => {
              e.preventDefault();
              onExitLegal();
            }}
            className="whitespace-nowrap shrink-0 flex items-center"
            aria-label="Back to RTOIQ"
          >
            <RtoiqLogo variant="full" className="h-6 w-auto" />
          </a>

          <nav
            aria-label="Legal documents"
            className="hidden md:flex items-center gap-5 text-xs font-medium text-neutral-600 dark:text-neutral-400 overflow-x-auto"
          >
            {LEGAL_ROUTES.map((item) => (
              <a
                key={item.path}
                href={item.path}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateLegal(item.path);
                }}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors ${
                  item.path === route
                    ? 'text-black dark:text-white font-semibold border-b-2 border-black dark:border-white'
                    : 'hover:text-black dark:hover:text-white'
                }`}
              >
                {item.shortLabel}
              </a>
            ))}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={onExitLegal}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold bg-black text-white hover:bg-neutral-800 dark:bg-white dark:text-black dark:hover:bg-neutral-200 rounded-lg cursor-pointer whitespace-nowrap shrink-0 transition-colors"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>{isAuthenticated ? 'Back to Workspace' : 'Back to Home'}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Nav Strip */}
      <div className="md:hidden border-b border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] px-4 py-2 overflow-x-auto flex items-center gap-2">
        {LEGAL_ROUTES.map((item) => (
          <a
            key={item.path}
            href={item.path}
            onClick={(e) => {
              e.preventDefault();
              onNavigateLegal(item.path);
            }}
            className={`px-2.5 py-1 text-xs rounded-md whitespace-nowrap shrink-0 ${
              item.path === route
                ? 'bg-black text-white dark:bg-white dark:text-black font-semibold'
                : 'text-neutral-600 dark:text-neutral-400 border border-neutral-200 dark:border-neutral-800'
            }`}
          >
            {item.shortLabel}
          </a>
        ))}
      </div>

      {/* Main Legal Document Body */}
      <main className="flex-1 max-w-4xl w-full mx-auto px-6 py-8 sm:py-10 space-y-6">
        <div className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
          <div className="flex items-center gap-2.5 text-neutral-700 dark:text-neutral-300">
            <FileText className="w-4 h-4 text-[#009655] dark:text-emerald-400 shrink-0" />
            <span>
              Document: <strong className="text-black dark:text-white">{activeMeta.title}</strong> · Terms Version{' '}
              <span className="font-mono">{CURRENT_TERMS_VERSION}</span>
            </span>
          </div>
          <div className="inline-flex items-center gap-1.5 text-[11px] font-mono text-neutral-500 dark:text-neutral-400 shrink-0">
            <ShieldCheck className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
            <span>Template Notice: Legal Review Required Before Launch</span>
          </div>
        </div>

        <article className="rounded-xl border border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113] p-6 sm:p-10 space-y-4">
          {renderedBlocks}
        </article>
      </main>

      {/* Footer with All Legal Routes */}
      <footer className="border-t border-neutral-200 dark:border-neutral-800 bg-white dark:bg-[#111113]">
        <div className="max-w-5xl mx-auto px-6 py-5 flex flex-col sm:flex-row sm:items-center justify-between gap-4 text-xs text-neutral-500 dark:text-neutral-400">
          <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
            <span className="font-semibold text-black dark:text-white">RTOIQ</span>
            {LEGAL_ROUTES.map((item) => (
              <a
                key={item.path}
                href={item.path}
                onClick={(e) => {
                  e.preventDefault();
                  onNavigateLegal(item.path);
                }}
                className="hover:text-black dark:hover:text-white underline underline-offset-4 whitespace-nowrap"
              >
                {item.shortLabel}
              </a>
            ))}
          </div>
          <button
            type="button"
            onClick={onToggleTheme}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 border border-neutral-200 dark:border-neutral-800 rounded-lg hover:bg-neutral-50 dark:hover:bg-neutral-900 text-neutral-700 dark:text-neutral-300 cursor-pointer whitespace-nowrap self-start sm:self-auto"
          >
            {theme === 'dark' ? (
              <>
                <Sun className="w-3.5 h-3.5" />
                <span>Light mode</span>
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5" />
                <span>Dark mode</span>
              </>
            )}
          </button>
        </div>
      </footer>
    </div>
  );
};
