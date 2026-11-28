import type { APIRoute } from 'astro';

// Closed to crawlers unless DOCS_INDEXABLE=true is set at build time.
const indexable = process.env.DOCS_INDEXABLE === 'true';

export const GET: APIRoute = ({ site }) => {
  const lines = ['User-agent: *', indexable ? 'Allow: /' : 'Disallow: /'];
  if (indexable && site) lines.push('', `Sitemap: ${new URL('sitemap-index.xml', site)}`);
  return new Response(lines.join('\n') + '\n', { headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
};
