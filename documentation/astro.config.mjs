import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import starlightLinksValidator from 'starlight-links-validator';

// Release number without the leading "v"; "dev" for any build that is not a release.
const version = process.env.VERSION || 'dev';
// Short commit of a preview build, shown next to the version.
const commit = process.env.COMMIT || '';
// Without a site URL there is no sitemap and no canonical link.
const site = process.env.DOCS_SITE_URL || undefined;
const indexable = process.env.DOCS_INDEXABLE === 'true';

export default defineConfig({
  site,
  // The page was renamed: its old address still leads to it.
  redirects: { '/accounts-and-sign-in/': '/user-accounts-and-sign-in/' },
  vite: {
    // Read from pages and examples as `import.meta.env.DOCS_VERSION`.
    define: {
      'import.meta.env.DOCS_VERSION': JSON.stringify(version),
      'import.meta.env.DOCS_COMMIT': JSON.stringify(commit),
    },
  },
  integrations: [
    starlight({
      title: 'troisfrancs',
      // A broken internal link or anchor fails the build.
      plugins: [starlightLinksValidator()],
      favicon: '/favicon.svg',
      social: [{ icon: 'github', label: 'GitHub', href: 'https://github.com/jgautrais/troisfrancs' }],
      // Tokens and fonts are shared with the app: design/ at the repository root.
      customCss: ['../design/fonts.css', '../design/tokens.css', './src/styles/theme.css'],
      components: { SiteTitle: './src/components/SiteTitle.astro' },
      head: indexable ? [] : [{ tag: 'meta', attrs: { name: 'robots', content: 'noindex' } }],
    }),
  ],
});
